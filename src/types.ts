export type UserRole = 'Admin' | 'Management' | 'Staff';

export type TaskStatus = 'Pending' | 'In Progress' | 'Completed' | 'Blocked';
export type TaskPriority = 'Low' | 'Medium' | 'High';
export type TaskCategory =
  | 'Operations'
  | 'Administration'
  | 'Programmes'
  | 'Communications'
  | 'Facilities'
  | 'Finance'
  | 'General';
export type TaskRecurrence = 'None' | 'Daily' | 'Weekly' | 'Monthly';

export type AttendanceStatus = 'Present' | 'Absent' | 'Leave' | 'Remote';

export type WeeklyReportStatus = 'Submitted' | 'Reviewed';

export type CalendarCategory = 'Meeting' | 'Deadline' | 'Programme' | 'Office Event';

export type InventoryCondition = 'Good' | 'Fair' | 'Needs Repair' | 'Out of Service';

export type RecordCategory =
  | 'Administrative documents'
  | 'Receipts and invoices'
  | 'Programme documents'
  | 'Meeting minutes'
  | 'Programme readiness checklists'
  | 'Other office records';

export type AccessLevel = 'all' | 'management' | 'admin';

export type NavSection = 'dashboard' | 'tasks' | 'staff' | 'calendar' | 'inventory' | 'records';

export const RECORD_CATEGORIES: RecordCategory[] = [
  'Administrative documents',
  'Receipts and invoices',
  'Programme documents',
  'Meeting minutes',
  'Programme readiness checklists',
  'Other office records',
];

export const TASK_STATUSES: TaskStatus[] = ['Pending', 'In Progress', 'Completed', 'Blocked'];
export const TASK_PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High'];
export const TASK_CATEGORIES: TaskCategory[] = [
  'Operations',
  'Administration',
  'Programmes',
  'Communications',
  'Facilities',
  'Finance',
  'General',
];
export const TASK_RECURRENCES: TaskRecurrence[] = ['None', 'Daily', 'Weekly', 'Monthly'];
export const ATTENDANCE_STATUSES: AttendanceStatus[] = ['Present', 'Absent', 'Leave', 'Remote'];
export const CALENDAR_CATEGORIES: CalendarCategory[] = ['Meeting', 'Deadline', 'Programme', 'Office Event'];
export const INVENTORY_CONDITIONS: InventoryCondition[] = ['Good', 'Fair', 'Needs Repair', 'Out of Service'];
export const INVENTORY_CATEGORIES: string[] = [
  'Computing & Tech',
  'Audio & Visual',
  'Furniture',
  'Stationery & Supplies',
  'Power & Networking',
  'Other Assets',
];

export type AttendanceVerificationMethod = 'QR Scan' | 'Manual' | 'Admin Correction';
export type EventStatus = 'Scheduled' | 'Completed' | 'Cancelled';
export type EventRecurrence = 'None' | 'Daily' | 'Weekly' | 'Monthly';

export const EVENT_STATUSES: EventStatus[] = ['Scheduled', 'Completed', 'Cancelled'];
export const EVENT_RECURRENCES: EventRecurrence[] = ['None', 'Daily', 'Weekly', 'Monthly'];

// Mirrors firebase-blueprint.json validation limits verbatim
export const LIMITS = {
  id: 128,
  displayName: 100,
  position: 100,
  email: 160,
  phone: 40,
  emergencyContact: 160,
  taskTitle: 140,
  taskDescription: 1200,
  taskDeliverables: 600,
  taskUpdateNote: 800,
  taskBlockedReason: 300,
  subtaskTitle: 120,
  maxSubtasks: 12,
  maxEstimatedHours: 500,
  notes: 800,
  attendanceNotes: 400,
  reportLong: 1500,
  reportMedium: 1000,
  reviewNote: 600,
  eventTitle: 140,
  eventRole: 80,
  location: 140,
  itemName: 140,
  itemCategory: 80,
  recordTitle: 160,
  recordDescription: 1000,
  fileName: 180,
  url: 1000,
  filePath: 400,
  actionText: 120,
  qrCodeLabel: 60,
  maxEventAssignments: 10,
  maxEventDocuments: 10,
  maxEventChecklist: 12,
  eventChecklistTitle: 120,
  financeTitle: 140,
  financeCategory: 60,
  financeCounterparty: 120,
  financeReference: 80,
  financeNotes: 600,
  financeVoidReason: 300,
} as const;

export type FinanceEntryType = 'Income' | 'Expense';
export type FinanceStatus = 'Recorded' | 'Pending' | 'Approved' | 'Voided';
export type FinanceAccount = 'Cash / Petty Cash' | 'Bank Transfer' | 'Card / POS' | 'Mobile Money';
export type FinanceCurrency = 'NGN' | 'USD' | 'GBP' | 'EUR';

export const FINANCE_TYPES: FinanceEntryType[] = ['Expense', 'Income'];
export const FINANCE_STATUSES: FinanceStatus[] = ['Recorded', 'Pending', 'Approved', 'Voided'];
export const FINANCE_ACCOUNTS: FinanceAccount[] = [
  'Cash / Petty Cash',
  'Bank Transfer',
  'Card / POS',
  'Mobile Money',
];
export const FINANCE_CURRENCIES: FinanceCurrency[] = ['NGN', 'USD', 'GBP', 'EUR'];

export const CURRENCY_SYMBOLS: Record<FinanceCurrency, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
};

export const INCOME_CATEGORIES: string[] = [
  'Coworking & Desk Fees',
  'Event & Space Booking',
  'Training & Programme Fees',
  'Grant / Sponsorship',
  'Sales & Services',
  'Petty Cash Top-up',
  'Other Income',
];

export const EXPENSE_CATEGORIES: string[] = [
  'Utilities & Power',
  'Internet & Comms',
  'Office Supplies',
  'Repairs & Maintenance',
  'Transport & Logistics',
  'Refreshments & Catering',
  'Programme Costs',
  'Cleaning & Security',
  'Vendor Services',
  'Other Expense',
];

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export const BOOTSTRAP_ADMIN_EMAIL = 'kolawoles445@gmail.com';

export function clampString(value: string, max: number): string {
  return value.trim().slice(0, max);
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, LIMITS.id);
}

export interface TimestampLike {
  toDate?: () => Date;
  seconds?: number;
}

export interface StaffDirectoryEntry {
  uid: string;
  displayName: string;
  position: string;
  role: UserRole;
  isActive: boolean;
  avatarUrl?: string;
  joinedDate: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface StaffPrivateInfo {
  uid: string;
  email: string;
  phone: string;
  emergencyContact?: string;
  isSample: boolean;
  updatedAt?: TimestampLike | string | null;
}

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  deliverables: string;
  assigneeId: string;
  assigneeName: string;
  createdBy: string;
  createdByName: string;
  priority: TaskPriority;
  status: TaskStatus;
  deadline: string;
  category?: TaskCategory;
  startDate?: string;
  subtasks?: TaskSubtask[];
  blockedReason?: string;
  recurrence?: TaskRecurrence;
  completedAt?: string;
  estimatedHours?: number;
  evidenceName?: string;
  evidenceUrl?: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface TaskUpdateItem {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  note: string;
  statusChange?: string;
  createdAt?: TimestampLike | string | null;
}

export interface QrAttendanceToken {
  id: string;
  date: string;
  shortCode: string;
  expiresAtMs: number;
  isActive: boolean;
  createdBy: string;
  createdByName: string;
  label: string;
  createdAt?: TimestampLike | string | null;
}

export interface AttendanceRecord {
  id: string;
  staffId: string;
  staffName: string;
  date: string;
  status: AttendanceStatus;
  checkInTime?: string;
  checkOutTime?: string;
  verificationMethod?: AttendanceVerificationMethod;
  qrTokenId?: string;
  verifiedAt?: string;
  notes?: string;
  correctionReason?: string;
  correctedBy?: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface WeeklyReport {
  id: string;
  staffId: string;
  staffName: string;
  weekStart: string;
  plannedActivities: string;
  completedActivities: string;
  outstandingTasks: string;
  challenges: string;
  nextWeekPriorities: string;
  status: WeeklyReportStatus;
  reviewNote?: string;
  reviewedBy?: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface EventAssignment {
  staffId: string;
  staffName: string;
  role: string;
}

export interface EventDocument {
  name: string;
  url: string;
  path?: string;
}

export interface EventCompletionReport {
  summary: string;
  attendanceCount: number;
  outcomes: string;
  lessonsLearned: string;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
}

export interface EventChecklistItem {
  id: string;
  title: string;
  done: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  category: CalendarCategory;
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  meetingLink?: string;
  description?: string;
  reminderMinutes: number;
  accessLevel: 'all' | 'management';
  status?: EventStatus;
  recurrence?: EventRecurrence;
  expectedAttendees?: number;
  eventChecklist?: EventChecklistItem[];
  assignments?: EventAssignment[];
  documents?: EventDocument[];
  completionReport?: EventCompletionReport;
  createdBy: string;
  createdByName: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  condition: InventoryCondition;
  location: string;
  dateRecorded: string;
  notes: string;
  photoUrl?: string;
  photoPath?: string;
  accessLevel: 'all';
  recordedBy: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface ReadinessChecklist {
  approval: boolean;
  budget: boolean;
  owner: boolean;
  venue: boolean;
  materials: boolean;
  logistics: boolean;
  contingency: boolean;
}

export const READINESS_ITEMS: { key: keyof ReadinessChecklist; label: string; hint: string }[] = [
  { key: 'approval', label: 'Approval', hint: 'Signed off by management' },
  { key: 'budget', label: 'Budget', hint: 'Costings reviewed and cleared' },
  { key: 'owner', label: 'Owner', hint: 'Lead coordinator confirmed' },
  { key: 'venue', label: 'Venue', hint: 'Space booked and inspected' },
  { key: 'materials', label: 'Materials', hint: 'Slides, guides, and supplies ready' },
  { key: 'logistics', label: 'Logistics', hint: 'Power, Wi-Fi, seating, refreshments' },
  { key: 'contingency', label: 'Contingency', hint: 'Backup plan documented' },
];

export function emptyChecklist(): ReadinessChecklist {
  return {
    approval: false,
    budget: false,
    owner: false,
    venue: false,
    materials: false,
    logistics: false,
    contingency: false,
  };
}

export interface OfficeRecord {
  id: string;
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
  uploadedBy: string;
  uploadedByName: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface FinanceEntry {
  id: string;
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
  status: FinanceStatus;
  receiptName?: string;
  receiptUrl?: string;
  receiptPath?: string;
  voidReason?: string;
  approvedBy?: string;
  approvedByName?: string;
  recordedBy: string;
  recordedByName: string;
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
  updatedAt?: TimestampLike | string | null;
}

export interface AccountingSettings {
  defaultCurrency: FinanceCurrency;
  openingCashBalance: number;
  openingBankBalance: number;
  updatedBy?: string;
  updatedAt?: TimestampLike | string | null;
}

export interface ActivityEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  section: 'tasks' | 'staff' | 'calendar' | 'inventory' | 'records' | 'accounting';
  targetTitle: string;
  visibility: 'team' | 'management';
  isSample: boolean;
  createdAt?: TimestampLike | string | null;
}

export interface CurrentUserContext {
  uid: string;
  displayName: string;
  email: string;
  position: string;
  role: UserRole;
  avatarUrl?: string;
  isPreviewMode: boolean;
}
