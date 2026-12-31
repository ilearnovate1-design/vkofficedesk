import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  clampString,
  LIMITS,
  sanitizeId,
  type AccessLevel,
  type AttendanceStatus,
  type CalendarCategory,
  type CalendarEvent,
  type CurrentUserContext,
  type EventAssignment,
  type EventChecklistItem,
  type EventCompletionReport,
  type EventDocument,
  type EventRecurrence,
  type EventStatus,
  type FinanceAccount,
  type FinanceCurrency,
  type FinanceEntryType,
  type FinanceStatus,
  type InventoryCondition,
  type QrAttendanceToken,
  type ReadinessChecklist,
  type RecordCategory,
  type TaskCategory,
  type TaskItem,
  type TaskPriority,
  type TaskRecurrence,
  type TaskStatus,
  type TaskSubtask,
  type UserRole,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import { buildSampleDataset } from './sampleData';
import { currentTimeHHMM, todayISO } from './dateUtils';
import { generateRandomTokenId, generateShortCode } from './qrUtils';
import { roundAmount } from './financeUtils';
import { getNextRecurringDate, sanitizeSubtasks } from './taskUtils';
import { getNextEventSpan, sanitizeEventChecklist } from './calendarUtils';

export async function logActivity(
  actor: CurrentUserContext,
  action: string,
  section: 'tasks' | 'staff' | 'calendar' | 'inventory' | 'records' | 'accounting',
  targetTitle: string,
  visibility: 'team' | 'management' = 'team',
): Promise<void> {
  if (actor.isPreviewMode) return;
  try {
    await addDoc(collection(db, 'activities'), {
      actorId: actor.uid,
      actorName: clampString(actor.displayName, LIMITS.displayName),
      action: clampString(action, LIMITS.actionText),
      section,
      targetTitle: clampString(targetTitle, LIMITS.recordTitle) || 'Entry',
      visibility,
      isSample: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-blocking audit trail error logged cleanly
    console.warn('Activity log skipped:', error);
  }
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  photoURL?: string | null,
): Promise<{ role: UserRole; position: string; displayName: string }> {
  const isBootstrapAdmin = email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const roleRef = doc(db, 'staffRoles', uid);
  const dirRef = doc(db, 'staffDirectory', uid);
  const privRef = doc(db, 'staffPrivate', uid);

  let role: UserRole = isBootstrapAdmin ? 'Admin' : 'Staff';
  try {
    const roleSnap = await getDoc(roleRef);
    if (roleSnap.exists()) {
      const data = roleSnap.data();
      if (data.role === 'Admin' || data.role === 'Management' || data.role === 'Staff') {
        role = data.role;
      }
    } else {
      await setDoc(roleRef, {
        uid,
        role,
        email: clampString(email, LIMITS.email),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffRoles/${uid}`);
  }

  let resolvedName = clampString(displayName || email.split('@')[0] || 'Hub Staff', LIMITS.displayName);
  let resolvedPosition = isBootstrapAdmin ? 'Administration Officer' : 'Hub Team Member';

  try {
    const dirSnap = await getDoc(dirRef);
    if (dirSnap.exists()) {
      const existing = dirSnap.data();
      resolvedName = (existing.displayName as string) || resolvedName;
      resolvedPosition = (existing.position as string) || resolvedPosition;
    } else {
      const payload: Record<string, unknown> = {
        uid,
        displayName: resolvedName,
        position: resolvedPosition,
        role,
        isActive: true,
        joinedDate: todayISO(),
        isSample: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.avatarUrl = clampString(photoURL, 500);
      await setDoc(dirRef, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffDirectory/${uid}`);
  }

  try {
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid,
        email: clampString(email, LIMITS.email),
        phone: '',
        isSample: false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffPrivate/${uid}`);
  }

  return { role, position: resolvedPosition, displayName: resolvedName };
}

export async function createTask(
  actor: CurrentUserContext,
  input: {
    title: string;
    description: string;
    deliverables: string;
    assigneeId: string;
    assigneeName: string;
    priority: TaskPriority;
    deadline: string;
    status?: TaskStatus;
    category?: TaskCategory;
    startDate?: string;
    subtasks?: TaskSubtask[];
    blockedReason?: string;
    recurrence?: TaskRecurrence;
    estimatedHours?: number;
  },
): Promise<string> {
  const path = 'tasks';
  const cleanSubtasks = sanitizeSubtasks(input.subtasks);
  const status: TaskStatus = input.status || 'Pending';
  try {
    const payload: Record<string, unknown> = {
      title: clampString(input.title, LIMITS.taskTitle),
      description: clampString(input.description, LIMITS.taskDescription),
      deliverables: clampString(input.deliverables, LIMITS.taskDeliverables),
      assigneeId: sanitizeId(input.assigneeId),
      assigneeName: clampString(input.assigneeName, LIMITS.displayName),
      createdBy: actor.uid,
      createdByName: clampString(actor.displayName, LIMITS.displayName),
      priority: input.priority,
      status,
      deadline: input.deadline,
      category: input.category || 'General',
      startDate: input.startDate || '',
      subtasks: cleanSubtasks,
      blockedReason: status === 'Blocked' ? clampString(input.blockedReason || '', LIMITS.taskBlockedReason) : '',
      recurrence: input.recurrence || 'None',
      completedAt: status === 'Completed' ? new Date().toISOString() : '',
      isSample: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof input.estimatedHours === 'number' && Number.isFinite(input.estimatedHours)) {
      payload.estimatedHours = Math.max(0, Math.min(LIMITS.maxEstimatedHours, Math.round(input.estimatedHours * 10) / 10));
    }
    const ref = await addDoc(collection(db, path), payload);
    await logActivity(actor, 'assigned task', 'tasks', input.title, 'team');
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTaskStatus(
  actor: CurrentUserContext,
  taskId: string,
  taskTitle: string,
  status: TaskStatus,
  options?: {
    evidence?: { name: string; url: string };
    blockedReason?: string;
  },
): Promise<void> {
  const path = `tasks/${taskId}`;
  const evidence = options?.evidence;
  const blockedReason = status === 'Blocked' ? clampString(options?.blockedReason || '', LIMITS.taskBlockedReason) : '';
  const completedAt = status === 'Completed' ? new Date().toISOString() : '';
  try {
    const patch: Record<string, unknown> = {
      status,
      blockedReason,
      completedAt,
      updatedAt: serverTimestamp(),
    };
    if (evidence) {
      patch.evidenceName = clampString(evidence.name, LIMITS.fileName);
      patch.evidenceUrl = clampString(evidence.url, LIMITS.url);
    }
    await updateDoc(doc(db, 'tasks', taskId), patch);
    let note = `Status updated to ${status}.`;
    if (status === 'Blocked' && blockedReason) {
      note = `Marked Blocked: ${blockedReason}`;
    } else if (evidence) {
      note = `Status updated to ${status} with evidence attached (${evidence.name}).`;
    }
    await addDoc(collection(db, 'tasks', taskId, 'updates'), {
      taskId,
      authorId: actor.uid,
      authorName: clampString(actor.displayName, LIMITS.displayName),
      note: clampString(note, LIMITS.taskUpdateNote),
      statusChange: status,
      createdAt: serverTimestamp(),
    });
    await logActivity(actor, `marked task ${status.toLowerCase()}`, 'tasks', taskTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTaskSubtasks(
  actor: CurrentUserContext,
  taskId: string,
  taskTitle: string,
  subtasks: TaskSubtask[],
): Promise<void> {
  const path = `tasks/${taskId}`;
  const cleanSubtasks = sanitizeSubtasks(subtasks);
  try {
    await updateDoc(doc(db, 'tasks', taskId), {
      subtasks: cleanSubtasks,
      updatedAt: serverTimestamp(),
    });
    const done = cleanSubtasks.filter((s) => s.done).length;
    await logActivity(actor, `updated checklist (${done}/${cleanSubtasks.length})`, 'tasks', taskTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTaskDetails(
  actor: CurrentUserContext,
  taskId: string,
  input: {
    title: string;
    description: string;
    deliverables: string;
    assigneeId: string;
    assigneeName: string;
    priority: TaskPriority;
    status: TaskStatus;
    deadline: string;
    category?: TaskCategory;
    startDate?: string;
    subtasks?: TaskSubtask[];
    blockedReason?: string;
    recurrence?: TaskRecurrence;
    estimatedHours?: number;
    existingCompletedAt?: string;
  },
): Promise<void> {
  const path = `tasks/${taskId}`;
  const patch: Record<string, unknown> = {
    title: clampString(input.title, LIMITS.taskTitle),
    description: clampString(input.description, LIMITS.taskDescription),
    deliverables: clampString(input.deliverables, LIMITS.taskDeliverables),
    assigneeId: sanitizeId(input.assigneeId),
    assigneeName: clampString(input.assigneeName, LIMITS.displayName),
    priority: input.priority,
    status: input.status,
    deadline: input.deadline,
    category: input.category || 'General',
    startDate: input.startDate || '',
    subtasks: sanitizeSubtasks(input.subtasks),
    blockedReason: input.status === 'Blocked' ? clampString(input.blockedReason || '', LIMITS.taskBlockedReason) : '',
    recurrence: input.recurrence || 'None',
    completedAt: input.status === 'Completed' ? input.existingCompletedAt || new Date().toISOString() : '',
    updatedAt: serverTimestamp(),
  };
  if (typeof input.estimatedHours === 'number' && Number.isFinite(input.estimatedHours)) {
    patch.estimatedHours = Math.max(0, Math.min(LIMITS.maxEstimatedHours, Math.round(input.estimatedHours * 10) / 10));
  }
  try {
    await updateDoc(doc(db, 'tasks', taskId), patch);
    await logActivity(actor, 'updated task', 'tasks', input.title, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cloneNextRecurringTask(
  actor: CurrentUserContext,
  task: TaskItem,
): Promise<string | null> {
  if (!task.recurrence || task.recurrence === 'None') return null;
  const nextDeadline = getNextRecurringDate(task.deadline, task.recurrence);
  const nextStart = task.startDate ? getNextRecurringDate(task.startDate, task.recurrence) : '';
  const resetSubtasks = (task.subtasks || []).map((s, idx) => ({
    id: sanitizeId(`${s.id}_${Date.now()}_${idx}`).slice(0, 64),
    title: s.title,
    done: false,
  }));
  return createTask(actor, {
    title: task.title,
    description: task.description,
    deliverables: task.deliverables,
    assigneeId: task.assigneeId,
    assigneeName: task.assigneeName,
    priority: task.priority,
    deadline: nextDeadline,
    status: 'Pending',
    category: task.category || 'General',
    startDate: nextStart,
    subtasks: resetSubtasks,
    recurrence: task.recurrence,
    estimatedHours: task.estimatedHours,
  });
}

export async function addTaskComment(
  actor: CurrentUserContext,
  taskId: string,
  taskTitle: string,
  note: string,
): Promise<void> {
  const path = `tasks/${taskId}/updates`;
  try {
    await addDoc(collection(db, 'tasks', taskId, 'updates'), {
      taskId,
      authorId: actor.uid,
      authorName: clampString(actor.displayName, LIMITS.displayName),
      note: clampString(note, LIMITS.taskUpdateNote),
      createdAt: serverTimestamp(),
    });
    await logActivity(actor, 'commented on task', 'tasks', taskTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteTask(taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tasks/${taskId}`);
  }
}

export async function createOfficeQrToken(
  actor: CurrentUserContext,
  ttlMinutes: number,
  label = 'Main Office Reception',
): Promise<QrAttendanceToken> {
  const tokenId = generateRandomTokenId();
  const shortCode = generateShortCode();
  const date = todayISO();
  const expiresAtMs = Math.round(Date.now() + Math.max(2, Math.min(120, ttlMinutes)) * 60 * 1000);
  try {
    // Deactivate any previous active tokens for today so old screenshots cannot be reused
    const oldSnap = await getDocs(
      query(collection(db, 'qrTokens'), where('isActive', '==', true), limit(20)),
    );
    const batch = writeBatch(db);
    oldSnap.forEach((d) => {
      batch.update(d.ref, { isActive: false });
    });
    batch.set(doc(db, 'qrTokens', tokenId), {
      date,
      shortCode,
      expiresAtMs,
      isActive: true,
      label: clampString(label, LIMITS.qrCodeLabel) || 'Main Office Reception',
      createdBy: actor.uid,
      createdByName: clampString(actor.displayName, LIMITS.displayName) || 'Staff',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      id: tokenId,
      date,
      shortCode,
      expiresAtMs,
      isActive: true,
      label: clampString(label, LIMITS.qrCodeLabel) || 'Main Office Reception',
      createdBy: actor.uid,
      createdByName: actor.displayName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `qrTokens/${tokenId}`);
  }
}

export async function deactivateOfficeQrToken(tokenId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'qrTokens', tokenId), { isActive: false });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `qrTokens/${tokenId}`);
  }
}

export async function verifyAndRecordQrAttendance(
  actor: CurrentUserContext,
  mode: 'in' | 'out',
  lookup: { tokenId?: string; shortCode?: string; status?: AttendanceStatus; notes?: string },
): Promise<{ time: string; label: string }> {
  const today = todayISO();
  let verifiedTokenId = '';
  let label = 'Office Desk';

  if (lookup.tokenId) {
    const cleanTokenId = sanitizeId(lookup.tokenId);
    let snap;
    try {
      snap = await getDoc(doc(db, 'qrTokens', cleanTokenId));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `qrTokens/${cleanTokenId}`);
    }
    if (!snap.exists()) {
      throw new Error('This QR code is not recognized. Ask reception for the current office code.');
    }
    const data = snap.data();
    if (!data.isActive) {
      throw new Error('This QR code has been rotated and is no longer active.');
    }
    if (data.date !== today) {
      throw new Error('This QR code is from another date and cannot be used today.');
    }
    if (typeof data.expiresAtMs !== 'number' || data.expiresAtMs < Date.now()) {
      throw new Error('This QR code has expired. Ask reception to display a fresh code.');
    }
    verifiedTokenId = snap.id;
    label = (data.label as string) || label;
  } else if (lookup.shortCode) {
    const compact = lookup.shortCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const normalized =
      compact.length === 6 ? `${compact.slice(0, 3)}-${compact.slice(3)}` : lookup.shortCode.trim().toUpperCase();
    let snap;
    try {
      snap = await getDocs(
        query(collection(db, 'qrTokens'), where('shortCode', '==', normalized), where('isActive', '==', true), limit(5)),
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'qrTokens');
    }
    const match = snap.docs.find((d) => {
      const data = d.data();
      return data.date === today && typeof data.expiresAtMs === 'number' && data.expiresAtMs >= Date.now();
    });
    if (!match) {
      throw new Error('Invalid or expired verification code. Check the code displayed at the office desk.');
    }
    verifiedTokenId = match.id;
    label = (match.data().label as string) || label;
  } else {
    throw new Error('No QR token or verification code provided.');
  }

  const time = currentTimeHHMM();
  const docId = `${sanitizeId(actor.uid)}_${today}`;
  const ref = doc(db, 'attendance', docId);
  const nowIso = new Date().toISOString();

  try {
    const existingSnap = await getDoc(ref);
    if (mode === 'out') {
      if (!existingSnap.exists()) {
        throw new Error('You must clock in before clocking out today.');
      }
      await updateDoc(ref, {
        checkOutTime: time,
        verificationMethod: 'QR Scan',
        qrTokenId: verifiedTokenId,
        verifiedAt: nowIso,
        updatedAt: serverTimestamp(),
      });
      await logActivity(actor, 'clocked out via QR', 'staff', `Out at ${time} · ${label}`, 'team');
    } else {
      const status = lookup.status || 'Present';
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          status,
          checkInTime: (existingSnap.data().checkInTime as string) || time,
          verificationMethod: 'QR Scan',
          qrTokenId: verifiedTokenId,
          verifiedAt: nowIso,
          notes: clampString(lookup.notes || '', LIMITS.attendanceNotes),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          staffId: actor.uid,
          staffName: clampString(actor.displayName, LIMITS.displayName),
          date: today,
          status,
          checkInTime: time,
          verificationMethod: 'QR Scan',
          qrTokenId: verifiedTokenId,
          verifiedAt: nowIso,
          notes: clampString(lookup.notes || '', LIMITS.attendanceNotes),
          isSample: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await logActivity(actor, 'clocked in via QR', 'staff', `In at ${time} · ${label}`, 'team');
    }
    return { time, label };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `attendance/${docId}`);
  }
}

export async function recordAttendanceCheckIn(
  actor: CurrentUserContext,
  status: AttendanceStatus,
  notes: string,
): Promise<void> {
  const date = todayISO();
  const docId = `${sanitizeId(actor.uid)}_${date}`;
  const ref = doc(db, 'attendance', docId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const updatePatch: Record<string, unknown> = {
        status,
        verificationMethod: 'Manual',
        notes: clampString(notes, LIMITS.attendanceNotes),
        updatedAt: serverTimestamp(),
      };
      if (status === 'Present' || status === 'Remote') {
        if (!snap.data().checkInTime) {
          updatePatch.checkInTime = currentTimeHHMM();
        }
      }
      await updateDoc(ref, updatePatch);
    } else {
      const payload: Record<string, unknown> = {
        staffId: actor.uid,
        staffName: clampString(actor.displayName, LIMITS.displayName),
        date,
        status,
        verificationMethod: 'Manual',
        notes: clampString(notes, LIMITS.attendanceNotes),
        isSample: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (status === 'Present' || status === 'Remote') {
        payload.checkInTime = currentTimeHHMM();
      }
      await setDoc(ref, payload);
    }
    await logActivity(
      actor,
      status === 'Leave' || status === 'Absent' ? `logged ${status.toLowerCase()}` : 'checked in',
      'staff',
      `${status} (${date})`,
      'team',
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `attendance/${docId}`);
  }
}

export async function recordAttendanceCheckOut(actor: CurrentUserContext): Promise<void> {
  const date = todayISO();
  const docId = `${sanitizeId(actor.uid)}_${date}`;
  const ref = doc(db, 'attendance', docId);
  const time = currentTimeHHMM();
  try {
    await updateDoc(ref, {
      checkOutTime: time,
      verificationMethod: 'Manual',
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'checked out', 'staff', `Checked out at ${time}`, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attendance/${docId}`);
  }
}

export async function adminCorrectAttendance(
  admin: CurrentUserContext,
  recordId: string,
  staffName: string,
  patch: {
    status: AttendanceStatus;
    checkInTime: string;
    checkOutTime: string;
    correctionReason: string;
  },
): Promise<void> {
  try {
    await updateDoc(doc(db, 'attendance', recordId), {
      status: patch.status,
      checkInTime: clampString(patch.checkInTime, 10),
      checkOutTime: clampString(patch.checkOutTime, 10),
      verificationMethod: 'Admin Correction',
      correctionReason: clampString(patch.correctionReason, LIMITS.attendanceNotes),
      correctedBy: admin.uid,
      updatedAt: serverTimestamp(),
    });
    await logActivity(admin, 'corrected attendance for', 'staff', staffName, 'management');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attendance/${recordId}`);
  }
}

export async function addOrUpdateStaffMember(
  actor: CurrentUserContext,
  input: {
    uid: string;
    displayName: string;
    position: string;
    role: UserRole;
    email: string;
    phone: string;
    emergencyContact?: string;
    joinedDate: string;
    isNew: boolean;
  },
): Promise<void> {
  const uid = sanitizeId(input.uid);
  try {
    const dirRef = doc(db, 'staffDirectory', uid);
    const privRef = doc(db, 'staffPrivate', uid);
    const roleRef = doc(db, 'staffRoles', uid);

    if (input.isNew) {
      await setDoc(dirRef, {
        uid,
        displayName: clampString(input.displayName, LIMITS.displayName),
        position: clampString(input.position, LIMITS.position),
        role: input.role,
        isActive: true,
        joinedDate: input.joinedDate,
        isSample: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(privRef, {
        uid,
        email: clampString(input.email, LIMITS.email),
        phone: clampString(input.phone, LIMITS.phone),
        emergencyContact: clampString(input.emergencyContact || '', LIMITS.emergencyContact),
        isSample: false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(dirRef, {
        displayName: clampString(input.displayName, LIMITS.displayName),
        position: clampString(input.position, LIMITS.position),
        role: input.role,
        joinedDate: input.joinedDate,
        updatedAt: serverTimestamp(),
      });
      await setDoc(
        privRef,
        {
          uid,
          email: clampString(input.email, LIMITS.email),
          phone: clampString(input.phone, LIMITS.phone),
          emergencyContact: clampString(input.emergencyContact || '', LIMITS.emergencyContact),
          isSample: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    if (actor.role === 'Admin') {
      await setDoc(roleRef, {
        uid,
        role: input.role,
        email: clampString(input.email, LIMITS.email),
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }

    await logActivity(
      actor,
      input.isNew ? 'added staff profile' : 'updated staff profile',
      'staff',
      input.displayName,
      'management',
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffDirectory/${uid}`);
  }
}

export async function updateOwnContactInfo(
  actor: CurrentUserContext,
  phone: string,
  emergencyContact: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'staffPrivate', actor.uid), {
      phone: clampString(phone, LIMITS.phone),
      emergencyContact: clampString(emergencyContact, LIMITS.emergencyContact),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `staffPrivate/${actor.uid}`);
  }
}

export async function submitWeeklyReport(
  actor: CurrentUserContext,
  input: {
    weekStart: string;
    plannedActivities: string;
    completedActivities: string;
    outstandingTasks: string;
    challenges: string;
    nextWeekPriorities: string;
  },
): Promise<void> {
  const path = 'weeklyReports';
  try {
    await addDoc(collection(db, path), {
      staffId: actor.uid,
      staffName: clampString(actor.displayName, LIMITS.displayName),
      weekStart: input.weekStart,
      plannedActivities: clampString(input.plannedActivities, LIMITS.reportLong),
      completedActivities: clampString(input.completedActivities, LIMITS.reportLong),
      outstandingTasks: clampString(input.outstandingTasks, LIMITS.reportMedium),
      challenges: clampString(input.challenges, LIMITS.reportMedium),
      nextWeekPriorities: clampString(input.nextWeekPriorities, LIMITS.reportMedium),
      status: 'Submitted',
      isSample: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'submitted weekly report', 'staff', `Week of ${input.weekStart}`, 'management');
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function reviewWeeklyReport(
  actor: CurrentUserContext,
  reportId: string,
  staffName: string,
  reviewNote: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'weeklyReports', reportId), {
      status: 'Reviewed',
      reviewNote: clampString(reviewNote, LIMITS.reviewNote),
      reviewedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'reviewed weekly report for', 'staff', staffName, 'management');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `weeklyReports/${reportId}`);
  }
}

export async function saveCalendarEvent(
  actor: CurrentUserContext,
  input: {
    id?: string;
    title: string;
    category: CalendarCategory;
    date: string;
    endDate?: string;
    startTime: string;
    endTime: string;
    location: string;
    meetingLink?: string;
    description: string;
    reminderMinutes: number;
    accessLevel: 'all' | 'management';
    status?: EventStatus;
    recurrence?: EventRecurrence;
    expectedAttendees?: number;
    eventChecklist?: EventChecklistItem[];
    assignments?: EventAssignment[];
    documents?: EventDocument[];
  },
): Promise<string | void> {
  const cleanAssignments = (input.assignments || [])
    .slice(0, LIMITS.maxEventAssignments)
    .map((a) => ({
      staffId: sanitizeId(a.staffId),
      staffName: clampString(a.staffName, LIMITS.displayName),
      role: clampString(a.role, LIMITS.eventRole),
    }));

  const cleanDocuments = (input.documents || [])
    .slice(0, LIMITS.maxEventDocuments)
    .map((d) => ({
      name: clampString(d.name, LIMITS.fileName),
      url: clampString(d.url, LIMITS.url),
      ...(d.path ? { path: clampString(d.path, LIMITS.filePath) } : {}),
    }));

  const payload: Record<string, unknown> = {
    title: clampString(input.title, LIMITS.eventTitle),
    category: input.category,
    date: input.date,
    endDate: input.endDate && input.endDate >= input.date ? input.endDate : '',
    startTime: clampString(input.startTime, 10),
    endTime: clampString(input.endTime, 10),
    location: clampString(input.location, LIMITS.location),
    meetingLink: clampString(input.meetingLink || '', 500),
    description: clampString(input.description, LIMITS.notes),
    reminderMinutes: Math.max(0, Math.min(10080, Math.round(input.reminderMinutes))),
    accessLevel: input.accessLevel,
    status: input.status || 'Scheduled',
    recurrence: input.recurrence || 'None',
    eventChecklist: sanitizeEventChecklist(input.eventChecklist),
    assignments: cleanAssignments,
    documents: cleanDocuments,
    updatedAt: serverTimestamp(),
  };

  if (typeof input.expectedAttendees === 'number' && Number.isFinite(input.expectedAttendees)) {
    payload.expectedAttendees = Math.max(0, Math.min(100000, Math.round(input.expectedAttendees)));
  }

  try {
    if (input.id) {
      await updateDoc(doc(db, 'calendarEvents', input.id), payload);
      await logActivity(actor, 'updated event', 'calendar', input.title, input.accessLevel === 'all' ? 'team' : 'management');
      return input.id;
    } else {
      const ref = await addDoc(collection(db, 'calendarEvents'), {
        ...payload,
        createdBy: actor.uid,
        createdByName: clampString(actor.displayName, LIMITS.displayName),
        isSample: false,
        createdAt: serverTimestamp(),
      });
      await logActivity(actor, 'scheduled event', 'calendar', input.title, input.accessLevel === 'all' ? 'team' : 'management');
      return ref.id;
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, 'calendarEvents');
  }
}

export async function updateEventChecklist(
  actor: CurrentUserContext,
  eventId: string,
  eventTitle: string,
  eventChecklist: EventChecklistItem[],
): Promise<void> {
  const clean = sanitizeEventChecklist(eventChecklist);
  try {
    await updateDoc(doc(db, 'calendarEvents', eventId), {
      eventChecklist: clean,
      updatedAt: serverTimestamp(),
    });
    const done = clean.filter((i) => i.done).length;
    await logActivity(actor, `updated event checklist (${done}/${clean.length})`, 'calendar', eventTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `calendarEvents/${eventId}`);
  }
}

export async function updateEventStatus(
  actor: CurrentUserContext,
  eventId: string,
  eventTitle: string,
  status: EventStatus,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'calendarEvents', eventId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, `marked event ${status.toLowerCase()}`, 'calendar', eventTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `calendarEvents/${eventId}`);
  }
}

export async function cloneNextRecurringEvent(
  actor: CurrentUserContext,
  evt: CalendarEvent,
): Promise<string | void> {
  if (!evt.recurrence || evt.recurrence === 'None') return;
  const { nextStart, nextEnd } = getNextEventSpan(evt.date, evt.endDate, evt.recurrence);
  const resetChecklist = (evt.eventChecklist || []).map((item, idx) => ({
    id: sanitizeId(`${item.id}_${Date.now()}_${idx}`).slice(0, 64),
    title: item.title,
    done: false,
  }));
  return saveCalendarEvent(actor, {
    title: evt.title,
    category: evt.category,
    date: nextStart,
    endDate: nextEnd,
    startTime: evt.startTime || '',
    endTime: evt.endTime || '',
    location: evt.location || '',
    meetingLink: evt.meetingLink || '',
    description: evt.description || '',
    reminderMinutes: evt.reminderMinutes,
    accessLevel: evt.accessLevel,
    status: 'Scheduled',
    recurrence: evt.recurrence,
    expectedAttendees: evt.expectedAttendees,
    eventChecklist: resetChecklist,
    assignments: evt.assignments || [],
    documents: [],
  });
}

export async function updateEventDocuments(
  actor: CurrentUserContext,
  eventId: string,
  eventTitle: string,
  documents: EventDocument[],
): Promise<void> {
  const cleanDocuments = documents.slice(0, LIMITS.maxEventDocuments).map((d) => ({
    name: clampString(d.name, LIMITS.fileName),
    url: clampString(d.url, LIMITS.url),
    ...(d.path ? { path: clampString(d.path, LIMITS.filePath) } : {}),
  }));
  try {
    await updateDoc(doc(db, 'calendarEvents', eventId), {
      documents: cleanDocuments,
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'attached document to event', 'calendar', eventTitle, 'team');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `calendarEvents/${eventId}`);
  }
}

export async function saveEventCompletionReport(
  actor: CurrentUserContext,
  eventId: string,
  eventTitle: string,
  report: {
    summary: string;
    attendanceCount: number;
    outcomes: string;
    lessonsLearned: string;
  },
): Promise<EventCompletionReport> {
  const payload: EventCompletionReport = {
    summary: clampString(report.summary, LIMITS.reportLong),
    attendanceCount: Math.max(0, Math.min(100000, Math.round(report.attendanceCount))),
    outcomes: clampString(report.outcomes, LIMITS.reportMedium),
    lessonsLearned: clampString(report.lessonsLearned, LIMITS.reportMedium),
    submittedBy: actor.uid,
    submittedByName: clampString(actor.displayName, LIMITS.displayName),
    submittedAt: new Date().toISOString(),
  };
  try {
    await updateDoc(doc(db, 'calendarEvents', eventId), {
      status: 'Completed',
      completionReport: payload,
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'submitted completion report for', 'calendar', eventTitle, 'team');
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `calendarEvents/${eventId}`);
  }
}

export async function deleteCalendarEvent(eventId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'calendarEvents', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `calendarEvents/${eventId}`);
  }
}

export async function saveInventoryItem(
  actor: CurrentUserContext,
  input: {
    id?: string;
    name: string;
    category: string;
    quantity: number;
    condition: InventoryCondition;
    location: string;
    dateRecorded: string;
    notes: string;
    photoUrl?: string;
    photoPath?: string;
  },
): Promise<void> {
  const payload: Record<string, unknown> = {
    name: clampString(input.name, LIMITS.itemName),
    category: clampString(input.category, LIMITS.itemCategory),
    quantity: Math.max(0, Math.min(100000, Math.round(input.quantity))),
    condition: input.condition,
    location: clampString(input.location, LIMITS.location),
    dateRecorded: input.dateRecorded,
    notes: clampString(input.notes, LIMITS.notes),
    accessLevel: 'all',
    updatedAt: serverTimestamp(),
  };
  if (input.photoUrl) payload.photoUrl = clampString(input.photoUrl, LIMITS.url);
  if (input.photoPath) payload.photoPath = clampString(input.photoPath, LIMITS.filePath);

  try {
    if (input.id) {
      await updateDoc(doc(db, 'inventory', input.id), payload);
      await logActivity(actor, 'updated asset', 'inventory', input.name, 'team');
    } else {
      await addDoc(collection(db, 'inventory'), {
        ...payload,
        recordedBy: actor.uid,
        isSample: false,
        createdAt: serverTimestamp(),
      });
      await logActivity(actor, 'recorded asset', 'inventory', input.name, 'team');
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, 'inventory');
  }
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'inventory', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `inventory/${itemId}`);
  }
}

export async function saveOfficeRecord(
  actor: CurrentUserContext,
  input: {
    id?: string;
    title: string;
    category: RecordCategory;
    description: string;
    recordDate: string;
    accessLevel: AccessLevel;
    fileName?: string;
    fileUrl?: string;
    filePath?: string;
    fileSize?: number;
    checklist?: ReadinessChecklist;
  },
): Promise<void> {
  const payload: Record<string, unknown> = {
    title: clampString(input.title, LIMITS.recordTitle),
    category: input.category,
    description: clampString(input.description, LIMITS.recordDescription),
    recordDate: input.recordDate,
    accessLevel: input.accessLevel,
    updatedAt: serverTimestamp(),
  };
  if (input.fileName) payload.fileName = clampString(input.fileName, LIMITS.fileName);
  if (input.fileUrl) payload.fileUrl = clampString(input.fileUrl, LIMITS.url);
  if (input.filePath) payload.filePath = clampString(input.filePath, LIMITS.filePath);
  if (typeof input.fileSize === 'number') payload.fileSize = Math.max(0, Math.round(input.fileSize));
  if (input.checklist) payload.checklist = input.checklist;

  try {
    if (input.id) {
      await updateDoc(doc(db, 'records', input.id), payload);
      await logActivity(
        actor,
        'updated record',
        'records',
        input.title,
        input.accessLevel === 'all' ? 'team' : 'management',
      );
    } else {
      await addDoc(collection(db, 'records'), {
        ...payload,
        uploadedBy: actor.uid,
        uploadedByName: clampString(actor.displayName, LIMITS.displayName),
        isSample: false,
        createdAt: serverTimestamp(),
      });
      await logActivity(
        actor,
        input.category === 'Programme readiness checklists' ? 'created readiness checklist' : 'uploaded record',
        'records',
        input.title,
        input.accessLevel === 'all' ? 'team' : 'management',
      );
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, 'records');
  }
}

export async function deleteOfficeRecord(recordId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'records', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `records/${recordId}`);
  }
}

export async function saveFinanceEntry(
  actor: CurrentUserContext,
  input: {
    id?: string;
    type: FinanceEntryType;
    date: string;
    title: string;
    category: string;
    amount: number;
    currency: FinanceCurrency;
    account: FinanceAccount;
    counterparty: string;
    reference: string;
    notes: string;
    status?: FinanceStatus;
    receiptName?: string;
    receiptUrl?: string;
    receiptPath?: string;
  },
): Promise<void> {
  const isMgmt = actor.role === 'Admin' || actor.role === 'Management';
  const safeAmount = roundAmount(Math.max(0.01, Math.min(1000000000, input.amount)));
  const resolvedStatus: FinanceStatus = isMgmt ? input.status || 'Recorded' : 'Pending';

  const payload: Record<string, unknown> = {
    type: input.type,
    date: input.date,
    title: clampString(input.title, LIMITS.financeTitle),
    category: clampString(input.category, LIMITS.financeCategory),
    amount: safeAmount,
    currency: input.currency,
    account: input.account,
    counterparty: clampString(input.counterparty, LIMITS.financeCounterparty),
    reference: clampString(input.reference, LIMITS.financeReference),
    notes: clampString(input.notes, LIMITS.financeNotes),
    status: resolvedStatus,
    updatedAt: serverTimestamp(),
  };
  if (input.receiptName) payload.receiptName = clampString(input.receiptName, LIMITS.fileName);
  if (input.receiptUrl) payload.receiptUrl = clampString(input.receiptUrl, LIMITS.url);
  if (input.receiptPath) payload.receiptPath = clampString(input.receiptPath, LIMITS.filePath);

  try {
    if (input.id) {
      await updateDoc(doc(db, 'financeEntries', input.id), payload);
      await logActivity(actor, 'updated finance entry', 'accounting', input.title, 'management');
    } else {
      await addDoc(collection(db, 'financeEntries'), {
        ...payload,
        recordedBy: actor.uid,
        recordedByName: clampString(actor.displayName, LIMITS.displayName) || 'Staff',
        isSample: false,
        createdAt: serverTimestamp(),
      });
      await logActivity(
        actor,
        input.type === 'Income' ? 'recorded income' : resolvedStatus === 'Pending' ? 'submitted expense claim' : 'recorded expense',
        'accounting',
        input.title,
        'management',
      );
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, 'financeEntries');
  }
}

export async function approveFinanceEntry(
  actor: CurrentUserContext,
  entryId: string,
  title: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'financeEntries', entryId), {
      status: 'Approved',
      approvedBy: actor.uid,
      approvedByName: clampString(actor.displayName, LIMITS.displayName) || 'Manager',
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'approved finance entry', 'accounting', title, 'management');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `financeEntries/${entryId}`);
  }
}

export async function voidFinanceEntry(
  actor: CurrentUserContext,
  entryId: string,
  title: string,
  voidReason: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'financeEntries', entryId), {
      status: 'Voided',
      voidReason: clampString(voidReason, LIMITS.financeVoidReason) || 'Voided by management',
      updatedAt: serverTimestamp(),
    });
    await logActivity(actor, 'voided finance entry', 'accounting', title, 'management');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `financeEntries/${entryId}`);
  }
}

export async function deleteFinanceEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'financeEntries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `financeEntries/${entryId}`);
  }
}

export async function saveAccountingSettings(
  actor: CurrentUserContext,
  input: {
    defaultCurrency: FinanceCurrency;
    openingCashBalance: number;
    openingBankBalance: number;
  },
): Promise<void> {
  try {
    await setDoc(doc(db, 'settings', 'accounting'), {
      defaultCurrency: input.defaultCurrency,
      openingCashBalance: roundAmount(Math.max(-1000000000, Math.min(1000000000, input.openingCashBalance))),
      openingBankBalance: roundAmount(Math.max(-1000000000, Math.min(1000000000, input.openingBankBalance))),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/accounting');
  }
}

// Explicit Admin-triggered sample data loader (every document flagged isSample: true)
export async function loadSampleDataToFirestore(admin: CurrentUserContext): Promise<void> {
  const sample = buildSampleDataset();
  const batch = writeBatch(db);

  sample.directory.forEach((d) => {
    batch.set(doc(db, 'staffDirectory', d.uid), {
      uid: d.uid,
      displayName: d.displayName,
      position: d.position,
      role: d.role,
      isActive: d.isActive,
      joinedDate: d.joinedDate,
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.privateInfo.forEach((p) => {
    batch.set(doc(db, 'staffPrivate', p.uid), {
      uid: p.uid,
      email: p.email,
      phone: p.phone,
      emergencyContact: p.emergencyContact || '',
      isSample: true,
      updatedAt: serverTimestamp(),
    });
  });

  sample.tasks.forEach((t) => {
    batch.set(doc(db, 'tasks', t.id), {
      title: t.title,
      description: t.description,
      deliverables: t.deliverables,
      assigneeId: t.assigneeId,
      assigneeName: t.assigneeName,
      createdBy: admin.uid,
      createdByName: admin.displayName,
      priority: t.priority,
      status: t.status,
      deadline: t.deadline,
      ...(t.category ? { category: t.category } : {}),
      ...(t.startDate ? { startDate: t.startDate } : {}),
      ...(t.subtasks ? { subtasks: t.subtasks } : {}),
      ...(t.blockedReason ? { blockedReason: t.blockedReason } : {}),
      ...(t.recurrence ? { recurrence: t.recurrence } : {}),
      ...(t.completedAt ? { completedAt: t.completedAt } : {}),
      ...(typeof t.estimatedHours === 'number' ? { estimatedHours: t.estimatedHours } : {}),
      ...(t.evidenceName ? { evidenceName: t.evidenceName } : {}),
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.attendance.slice(0, 4).forEach((a) => {
    batch.set(doc(db, 'attendance', a.id), {
      staffId: a.staffId,
      staffName: a.staffName,
      date: a.date,
      status: a.status,
      ...(a.checkInTime ? { checkInTime: a.checkInTime } : {}),
      notes: a.notes || '',
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.weeklyReports.forEach((r) => {
    batch.set(doc(db, 'weeklyReports', r.id), {
      staffId: r.staffId,
      staffName: r.staffName,
      weekStart: r.weekStart,
      plannedActivities: r.plannedActivities,
      completedActivities: r.completedActivities,
      outstandingTasks: r.outstandingTasks,
      challenges: r.challenges,
      nextWeekPriorities: r.nextWeekPriorities,
      status: r.status,
      ...(r.reviewNote ? { reviewNote: r.reviewNote, reviewedBy: admin.uid } : {}),
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.calendarEvents.forEach((e) => {
    batch.set(doc(db, 'calendarEvents', e.id), {
      title: e.title,
      category: e.category,
      date: e.date,
      ...(e.endDate ? { endDate: e.endDate } : {}),
      startTime: e.startTime || '',
      endTime: e.endTime || '',
      location: e.location || '',
      ...(e.meetingLink ? { meetingLink: e.meetingLink } : {}),
      description: e.description || '',
      reminderMinutes: e.reminderMinutes,
      accessLevel: e.accessLevel,
      status: e.status || 'Scheduled',
      ...(e.recurrence ? { recurrence: e.recurrence } : {}),
      ...(typeof e.expectedAttendees === 'number' ? { expectedAttendees: e.expectedAttendees } : {}),
      ...(e.eventChecklist ? { eventChecklist: e.eventChecklist } : {}),
      ...(e.assignments ? { assignments: e.assignments } : {}),
      ...(e.documents ? { documents: e.documents } : {}),
      ...(e.completionReport ? { completionReport: e.completionReport } : {}),
      createdBy: admin.uid,
      createdByName: admin.displayName,
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.inventory.forEach((i) => {
    batch.set(doc(db, 'inventory', i.id), {
      name: i.name,
      category: i.category,
      quantity: i.quantity,
      condition: i.condition,
      location: i.location,
      dateRecorded: i.dateRecorded,
      notes: i.notes,
      accessLevel: 'all',
      recordedBy: admin.uid,
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.records.forEach((r) => {
    batch.set(doc(db, 'records', r.id), {
      title: r.title,
      category: r.category,
      description: r.description,
      recordDate: r.recordDate,
      accessLevel: r.accessLevel,
      ...(r.fileName ? { fileName: r.fileName } : {}),
      ...(r.checklist ? { checklist: r.checklist } : {}),
      uploadedBy: admin.uid,
      uploadedByName: admin.displayName,
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  sample.activities.forEach((act) => {
    batch.set(doc(db, 'activities', act.id), {
      actorId: admin.uid,
      actorName: act.actorName,
      action: act.action,
      section: act.section,
      targetTitle: act.targetTitle,
      visibility: act.visibility,
      isSample: true,
      createdAt: serverTimestamp(),
    });
  });

  sample.financeEntries.forEach((fe) => {
    batch.set(doc(db, 'financeEntries', fe.id), {
      type: fe.type,
      date: fe.date,
      title: fe.title,
      category: fe.category,
      amount: fe.amount,
      currency: fe.currency,
      account: fe.account,
      counterparty: fe.counterparty,
      reference: fe.reference,
      notes: fe.notes,
      status: fe.status,
      ...(fe.status === 'Approved'
        ? { approvedBy: admin.uid, approvedByName: admin.displayName }
        : {}),
      recordedBy: admin.uid,
      recordedByName: admin.displayName,
      isSample: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sample_data_batch');
  }
}

export async function clearSampleDataFromFirestore(): Promise<number> {
  const collections = [
    'staffDirectory',
    'staffPrivate',
    'tasks',
    'attendance',
    'weeklyReports',
    'calendarEvents',
    'inventory',
    'records',
    'activities',
    'financeEntries',
  ];
  let removed = 0;
  try {
    const batch = writeBatch(db);
    for (const colName of collections) {
      const snap = await getDocs(query(collection(db, colName), where('isSample', '==', true), limit(50)));
      snap.forEach((d) => {
        batch.delete(d.ref);
        removed++;
      });
    }
    if (removed > 0) await batch.commit();
    return removed;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'sample_data_clear');
  }
}
