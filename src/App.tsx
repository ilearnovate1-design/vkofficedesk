import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import {
  type AccountingSettings,
  type ActivityEntry,
  type AttendanceRecord,
  type CalendarEvent,
  type CurrentUserContext,
  type FinanceEntry,
  type InventoryItem,
  type NavSection,
  type OfficeRecord,
  type QrAttendanceToken,
  type StaffDirectoryEntry,
  type StaffPrivateInfo,
  type TaskItem,
  type UserRole,
  type WeeklyReport,
} from './types';
import {
  auth,
  db,
  formatFriendlyFirebaseError,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebase';
import { buildSampleDataset } from './lib/sampleData';
import {
  clearSampleDataFromFirestore,
  ensureUserProfile,
  loadSampleDataToFirestore,
} from './lib/workspaceData';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastProvider, useToast } from './components/ui/Toast';
import { SignInScreen } from './components/SignInScreen';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { TasksView } from './components/TasksView';
import { StaffView } from './components/StaffView';
import { CalendarView } from './components/CalendarView';
import { InventoryView } from './components/InventoryView';
import { RecordsView } from './components/RecordsView';

function OfficeDeskApp() {
  const { showToast } = useToast();

  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<CurrentUserContext | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [staffInitialTab, setStaffInitialTab] = useState<'directory' | 'attendance' | 'reports'>('directory');
  const [reportSubTab, setReportSubTab] = useState<'weekly' | 'centralised'>('weekly');
  const [activeQrToken, setActiveQrToken] = useState<QrAttendanceToken | null>(null);

  const [taskCreateSignal, setTaskCreateSignal] = useState(0);
  const [recordCreateSignal, setRecordCreateSignal] = useState(0);
  const [financeCreateSignal, setFinanceCreateSignal] = useState(0);
  const [recordsInitialTab, setRecordsInitialTab] = useState<'documents' | 'accounting'>('documents');

  const [loadingData, setLoadingData] = useState(false);
  const [directory, setDirectory] = useState<StaffDirectoryEntry[]>([]);
  const [privateInfo, setPrivateInfo] = useState<StaffPrivateInfo[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [records, setRecords] = useState<OfficeRecord[]>([]);
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [financeEntries, setFinanceEntries] = useState<FinanceEntry[]>([]);
  const [accountingSettings, setAccountingSettings] = useState<AccountingSettings>({
    defaultCurrency: 'NGN',
    openingCashBalance: 0,
    openingBankBalance: 0,
  });

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser((prev) => (prev?.isPreviewMode ? prev : null));
        setAuthReady(true);
        return;
      }
      try {
        const profile = await ensureUserProfile(
          fbUser.uid,
          fbUser.email || '',
          fbUser.displayName || '',
          fbUser.photoURL,
        );
        setUser({
          uid: fbUser.uid,
          displayName: profile.displayName,
          email: fbUser.email || '',
          position: profile.position,
          role: profile.role,
          avatarUrl: fbUser.photoURL || undefined,
          isPreviewMode: false,
        });
        setAuthError(null);
      } catch (err) {
        setAuthError(formatFriendlyFirebaseError(err));
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const fetchLiveWorkspace = useCallback(async (ctx: CurrentUserContext) => {
    setLoadingData(true);
    const isMgmt = ctx.role === 'Admin' || ctx.role === 'Management';
    const isAdmin = ctx.role === 'Admin';

    try {
      // Directory (public non-PII)
      const dirQuery = isMgmt
        ? query(collection(db, 'staffDirectory'), limit(50))
        : query(collection(db, 'staffDirectory'), where('isActive', '==', true), limit(50));
      const dirSnap = await getDocs(dirQuery);
      setDirectory(dirSnap.docs.map((d) => d.data() as StaffDirectoryEntry));

      // Private PII (strictly own or Management/Admin)
      const privQuery = isMgmt
        ? query(collection(db, 'staffPrivate'), limit(50))
        : query(collection(db, 'staffPrivate'), where('uid', '==', ctx.uid), limit(1));
      const privSnap = await getDocs(privQuery);
      setPrivateInfo(privSnap.docs.map((d) => d.data() as StaffPrivateInfo));

      // Tasks (scoped for Staff)
      const tasksQuery = isMgmt
        ? query(collection(db, 'tasks'), limit(100))
        : query(collection(db, 'tasks'), where('assigneeId', '==', ctx.uid), limit(100));
      const tasksSnap = await getDocs(tasksQuery);
      setTasks(tasksSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskItem, 'id'>) })));

      // Attendance
      const attQuery = isMgmt
        ? query(collection(db, 'attendance'), limit(100))
        : query(collection(db, 'attendance'), where('staffId', '==', ctx.uid), limit(60));
      const attSnap = await getDocs(attQuery);
      setAttendance(
        attSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })),
      );

      // Weekly Reports
      const repQuery = isMgmt
        ? query(collection(db, 'weeklyReports'), limit(60))
        : query(collection(db, 'weeklyReports'), where('staffId', '==', ctx.uid), limit(40));
      const repSnap = await getDocs(repQuery);
      setReports(
        repSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WeeklyReport, 'id'>) })),
      );

      // Calendar Events
      const evtQuery = isMgmt
        ? query(collection(db, 'calendarEvents'), limit(100))
        : query(collection(db, 'calendarEvents'), where('accessLevel', '==', 'all'), limit(100));
      const evtSnap = await getDocs(evtQuery);
      setEvents(
        evtSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CalendarEvent, 'id'>) })),
      );

      // Inventory
      const invSnap = await getDocs(
        query(collection(db, 'inventory'), where('accessLevel', '==', 'all'), limit(100)),
      );
      setInventory(
        invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItem, 'id'>) })),
      );

      // Records (role-scoped)
      const recQuery = isAdmin
        ? query(collection(db, 'records'), limit(100))
        : isMgmt
          ? query(collection(db, 'records'), where('accessLevel', 'in', ['all', 'management']), limit(100))
          : query(collection(db, 'records'), where('accessLevel', '==', 'all'), limit(100));
      const recSnap = await getDocs(recQuery);
      setRecords(
        recSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OfficeRecord, 'id'>) })),
      );

      // Recent Activities (sort client-side to avoid composite index requirement)
      const actQuery = isMgmt
        ? query(collection(db, 'activities'), limit(40))
        : query(collection(db, 'activities'), where('visibility', '==', 'team'), limit(40));
      const actSnap = await getDocs(actQuery);
      const actRows = actSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityEntry, 'id'>) }));
      actRows.sort((a, b) => {
        const at = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) : (a.createdAt?.seconds || 0) * 1000;
        const bt = typeof b.createdAt === 'string' ? Date.parse(b.createdAt) : (b.createdAt?.seconds || 0) * 1000;
        return bt - at;
      });
      setActivities(actRows.slice(0, 25));

      // Active Office QR Token & Accounting Settings (Admin/Management)
      if (isMgmt) {
        const qrSnap = await getDocs(
          query(collection(db, 'qrTokens'), where('isActive', '==', true), limit(5)),
        );
        const validDoc = qrSnap.docs.find((d) => {
          const data = d.data();
          return typeof data.expiresAtMs === 'number' && data.expiresAtMs > Date.now();
        });
        if (validDoc) {
          const data = validDoc.data();
          setActiveQrToken({
            id: validDoc.id,
            date: data.date as string,
            shortCode: data.shortCode as string,
            expiresAtMs: data.expiresAtMs as number,
            isActive: Boolean(data.isActive),
            label: (data.label as string) || 'Main Office Reception',
            createdBy: data.createdBy as string,
            createdByName: data.createdByName as string,
          });
        } else {
          setActiveQrToken(null);
        }

        const accSnap = await getDoc(doc(db, 'settings', 'accounting'));
        if (accSnap.exists()) {
          const acc = accSnap.data();
          setAccountingSettings({
            defaultCurrency: (acc.defaultCurrency as AccountingSettings['defaultCurrency']) || 'NGN',
            openingCashBalance: Number(acc.openingCashBalance) || 0,
            openingBankBalance: Number(acc.openingBankBalance) || 0,
          });
        }
      }

      // Finance Entries (role-scoped: Management sees all, Staff sees own submitted claims)
      const finQuery = isMgmt
        ? query(collection(db, 'financeEntries'), limit(200))
        : query(collection(db, 'financeEntries'), where('recordedBy', '==', ctx.uid), limit(50));
      const finSnap = await getDocs(finQuery);
      setFinanceEntries(
        finSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FinanceEntry, 'id'>) })),
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'workspace');
      } catch (wrapped) {
        showToast(formatFriendlyFirebaseError(wrapped), 'error');
      }
    } finally {
      setLoadingData(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!authReady || !user || user.isPreviewMode) return;
    fetchLiveWorkspace(user);
  }, [authReady, user, fetchLiveWorkspace]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatFriendlyFirebaseError(err));
    }
  };

  const handleEnterPreview = () => {
    const sample = buildSampleDataset();
    setDirectory(sample.directory);
    setPrivateInfo(sample.privateInfo);
    setTasks(sample.tasks);
    setAttendance(sample.attendance);
    setReports(sample.weeklyReports);
    setEvents(sample.calendarEvents);
    setInventory(sample.inventory);
    setRecords(sample.records);
    setActivities(sample.activities);
    setFinanceEntries(sample.financeEntries);
    setAccountingSettings(sample.accountingSettings);
    setUser({
      uid: 'sample_tunde',
      displayName: 'Tunde Adeyemi',
      email: 'tunde@valuekonnect.example',
      position: 'Administration Officer',
      role: 'Admin',
      isPreviewMode: true,
    });
    setActiveSection('dashboard');
    showToast('Viewing local sample preview data. No changes are saved to Firebase.', 'info');
  };

  const handleSwitchPreviewRole = (role: UserRole) => {
    if (!user?.isPreviewMode) return;
    const match =
      role === 'Admin'
        ? { uid: 'sample_tunde', name: 'Tunde Adeyemi', pos: 'Administration Officer', email: 'tunde@valuekonnect.example' }
        : role === 'Management'
          ? { uid: 'sample_ada', name: 'Adaeze Okonkwo', pos: 'Hub Manager', email: 'adaeze@valuekonnect.example' }
          : { uid: 'sample_chidi', name: 'Chidi Eze', pos: 'Programme Coordinator', email: 'chidi@valuekonnect.example' };
    setUser({
      uid: match.uid,
      displayName: match.name,
      email: match.email,
      position: match.pos,
      role,
      isPreviewMode: true,
    });
    showToast(`Preview switched to ${role} view (${match.name}).`, 'info');
  };

  const handleSignOut = async () => {
    if (user?.isPreviewMode) {
      setUser(null);
      return;
    }
    try {
      await signOut(auth);
      setUser(null);
      setDirectory([]);
      setPrivateInfo([]);
      setTasks([]);
      setAttendance([]);
      setReports([]);
      setEvents([]);
      setInventory([]);
      setRecords([]);
      setActivities([]);
      setFinanceEntries([]);
    } catch (err) {
      showToast(formatFriendlyFirebaseError(err), 'error');
    }
  };

  const handleLoadSampleData = async () => {
    if (!user || user.isPreviewMode || user.role !== 'Admin') return;
    try {
      await loadSampleDataToFirestore(user);
      showToast('Sample records loaded. Each sample item is clearly labelled.');
      await fetchLiveWorkspace(user);
    } catch (err) {
      showToast(formatFriendlyFirebaseError(err), 'error');
    }
  };

  const handleClearSampleData = async () => {
    if (!user || user.isPreviewMode || user.role !== 'Admin') return;
    try {
      const removed = await clearSampleDataFromFirestore();
      showToast(`Removed ${removed} sample records.`);
      await fetchLiveWorkspace(user);
    } catch (err) {
      showToast(formatFriendlyFirebaseError(err), 'error');
    }
  };

  const hasSampleRecords =
    tasks.some((t) => t.isSample) ||
    directory.some((d) => d.isSample) ||
    records.some((r) => r.isSample) ||
    financeEntries.some((f) => f.isSample);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100">
        <p className="text-sm text-gray-500">Opening VK Office Desk…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <SignInScreen
        onGoogleSignIn={handleGoogleSignIn}
        onEnterPreview={handleEnterPreview}
        error={authError}
      />
    );
  }

  const refresh = () => {
    if (!user.isPreviewMode) fetchLiveWorkspace(user);
  };

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={(sec) => {
        setActiveSection(sec);
        if (sec === 'staff') setStaffInitialTab('directory');
        if (sec === 'records') setRecordsInitialTab('documents');
      }}
      user={user}
      onSignOut={handleSignOut}
      onSwitchPreviewRole={user.isPreviewMode ? handleSwitchPreviewRole : undefined}
      hasSampleRecords={hasSampleRecords}
      onLoadSampleData={handleLoadSampleData}
      onClearSampleData={handleClearSampleData}
    >
      {loadingData && tasks.length === 0 && directory.length === 0 ? (
        <div className="space-y-4">
          <div className="h-8 w-56 animate-pulse rounded-lg bg-gray-200" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-gray-200 bg-white" />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-xl border border-gray-200 bg-white" />
        </div>
      ) : (
        <>
          {activeSection === 'dashboard' && (
            <DashboardView
              user={user}
              tasks={tasks}
              attendance={attendance}
              events={events}
              activities={activities}
              financeEntries={financeEntries}
              accountingCurrency={accountingSettings.defaultCurrency}
              onNavigate={setActiveSection}
              onQuickCreateTask={() => {
                setActiveSection('tasks');
                setTaskCreateSignal((n) => n + 1);
              }}
              onQuickAttendance={() => {
                setStaffInitialTab('attendance');
                setActiveSection('staff');
              }}
              onQuickUploadRecord={() => {
                setRecordsInitialTab('documents');
                setActiveSection('records');
                setRecordCreateSignal((n) => n + 1);
              }}
              onQuickFinance={() => {
                setRecordsInitialTab('accounting');
                setActiveSection('records');
                setFinanceCreateSignal((n) => n + 1);
              }}
              onOpenAccounting={() => {
                setRecordsInitialTab('accounting');
                setActiveSection('records');
              }}
              onQuickReports={() => {
                setStaffInitialTab('reports');
                setReportSubTab('centralised');
                setActiveSection('staff');
              }}
              hasSampleRecords={hasSampleRecords}
              onLoadSampleData={handleLoadSampleData}
            />
          )}

          {activeSection === 'tasks' && (
            <TasksView
              user={user}
              tasks={tasks}
              staff={directory}
              openCreateSignal={taskCreateSignal}
              onPreviewMutate={user.isPreviewMode ? setTasks : undefined}
              onRefresh={refresh}
            />
          )}

          {activeSection === 'staff' && (
            <StaffView
              user={user}
              directory={directory}
              privateInfo={privateInfo}
              attendance={attendance}
              reports={reports}
              tasks={tasks}
              events={events}
              inventory={inventory}
              records={records}
              financeEntries={financeEntries}
              accountingCurrency={accountingSettings.defaultCurrency}
              activeQrToken={activeQrToken}
              onQrTokenChange={setActiveQrToken}
              initialTab={staffInitialTab}
              initialReportSubTab={reportSubTab}
              onRefresh={refresh}
              onPreviewUpdate={
                user.isPreviewMode
                  ? { setDirectory, setPrivateInfo, setAttendance, setReports, setRecords }
                  : undefined
              }
            />
          )}

          {activeSection === 'calendar' && (
            <CalendarView
              user={user}
              events={events}
              tasks={tasks}
              staff={directory}
              onPreviewMutate={user.isPreviewMode ? setEvents : undefined}
              onPreviewTaskAdd={
                user.isPreviewMode
                  ? (task) => setTasks((prev) => [task, ...prev])
                  : undefined
              }
              onOpenTasks={() => setActiveSection('tasks')}
              onRefresh={refresh}
            />
          )}

          {activeSection === 'inventory' && (
            <InventoryView
              user={user}
              items={inventory}
              onPreviewMutate={user.isPreviewMode ? setInventory : undefined}
              onRefresh={refresh}
            />
          )}

          {activeSection === 'records' && (
            <RecordsView
              user={user}
              records={records}
              financeEntries={financeEntries}
              accountingSettings={accountingSettings}
              initialTab={recordsInitialTab}
              openCreateSignal={recordCreateSignal}
              openFinanceCreateSignal={financeCreateSignal}
              onAccountingSettingsChange={setAccountingSettings}
              onPreviewMutate={user.isPreviewMode ? setRecords : undefined}
              onPreviewFinanceMutate={user.isPreviewMode ? setFinanceEntries : undefined}
              onRefresh={refresh}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <OfficeDeskApp />
      </ToastProvider>
    </ErrorBoundary>
  );
}
