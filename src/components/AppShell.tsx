import { type ReactNode } from 'react';
import {
  Calendar,
  CheckSquare,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Package,
  Users,
} from 'lucide-react';
import type { CurrentUserContext, NavSection, UserRole } from '../types';
import { BrandMark } from './ui/BrandMark';

export const NAV_ITEMS: { id: NavSection; label: string; shortLabel: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'tasks', label: 'Tasks', shortLabel: 'Tasks', icon: CheckSquare },
  { id: 'staff', label: 'Staff', shortLabel: 'Staff', icon: Users },
  { id: 'calendar', label: 'Calendar', shortLabel: 'Calendar', icon: Calendar },
  { id: 'inventory', label: 'Inventory', shortLabel: 'Assets', icon: Package },
  { id: 'records', label: 'Records', shortLabel: 'Records', icon: FolderOpen },
];

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  user: CurrentUserContext;
  onSignOut: () => void;
  onSwitchPreviewRole?: (role: UserRole) => void;
  primaryAction?: { label: string; onClick: () => void };
  hasSampleRecords?: boolean;
  onLoadSampleData?: () => void;
  onClearSampleData?: () => void;
  children: ReactNode;
}

export function AppShell({
  activeSection,
  onSelectSection,
  user,
  onSignOut,
  onSwitchPreviewRole,
  primaryAction,
  hasSampleRecords,
  onLoadSampleData,
  onClearSampleData,
  children,
}: AppShellProps) {
  const currentNav = NAV_ITEMS.find((n) => n.id === activeSection) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-gray-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-gray-100 px-5">
          <BrandMark size={26} />
          <span className="truncate font-display text-base font-bold tracking-tight text-gray-900">
            VK Office Desk
          </span>
        </div>

        <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-gray-400'}`}
                />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-gray-100 p-4">
          {user.isPreviewMode && onSwitchPreviewRole && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
              <p className="text-xs font-medium text-amber-900">Sample preview mode</p>
              <label className="mt-1.5 block text-xs text-amber-800" htmlFor="preview-role-select">
                View as role
              </label>
              <select
                id="preview-role-select"
                value={user.role}
                onChange={(e) => onSwitchPreviewRole(e.target.value as UserRole)}
                className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-gray-800"
              >
                <option value="Admin">Admin</option>
                <option value="Management">Management</option>
                <option value="Staff">Staff</option>
              </select>
            </div>
          )}

          {!user.isPreviewMode && user.role === 'Admin' && (
            <div className="mb-3 space-y-1.5">
              {hasSampleRecords ? (
                <button
                  type="button"
                  onClick={onClearSampleData}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                >
                  Clear sample data
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLoadSampleData}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                >
                  Load sample data
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="h-8 w-8 shrink-0 rounded-full border border-gray-200 object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700">
                {user.displayName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-gray-900">{user.displayName}</p>
              <p className="truncate text-xs text-gray-500">{user.role}</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title={user.isPreviewMode ? 'Exit preview' : 'Sign out'}
              aria-label={user.isPreviewMode ? 'Exit preview' : 'Sign out'}
              className="shrink-0 rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col pb-20 lg:pl-60 lg:pb-0">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-gray-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="lg:hidden">
              <BrandMark size={24} />
            </div>
            <h1 className="truncate font-display text-lg font-semibold text-gray-900">
              {currentNav.label}
            </h1>
            {user.isPreviewMode && (
              <span className="hidden text-xs text-amber-800 sm:inline whitespace-nowrap shrink-0">
                · Sample preview
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {primaryAction && (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                {primaryAction.label}
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              title={user.isPreviewMode ? 'Exit preview' : 'Sign out'}
              className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 lg:hidden"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Mobile Preview Notice Strip */}
        {user.isPreviewMode && onSwitchPreviewRole && (
          <div className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 lg:hidden">
            <span className="font-medium">Local sample preview</span>
            <select
              aria-label="Switch preview role"
              value={user.role}
              onChange={(e) => onSwitchPreviewRole(e.target.value as UserRole)}
              className="rounded border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-gray-800"
            >
              <option value="Admin">Role: Admin</option>
              <option value="Management">Role: Management</option>
              <option value="Staff">Role: Staff</option>
            </select>
          </div>
        )}

        <main className="print-main mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>

      {/* Compact Mobile Bottom Navigation (height ~60px, well under 15% cap) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-6 border-t border-gray-200 bg-white lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-blue-600' : 'text-gray-500'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="truncate">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
