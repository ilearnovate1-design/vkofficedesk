import { useState } from 'react';
import { ArrowRight, CheckSquare, Clock, FolderArchive, ShieldCheck } from 'lucide-react';
import { BrandMark } from './ui/BrandMark';

interface SignInScreenProps {
  onGoogleSignIn: () => Promise<void>;
  onEnterPreview: () => void;
  error: string | null;
}

export function SignInScreen({ onGoogleSignIn, onEnterPreview, error }: SignInScreenProps) {
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-4 py-10 sm:px-8">
        <div className="grid w-full items-stretch overflow-hidden rounded-2xl border border-gray-200 bg-white lg:grid-cols-12">
          {/* Left: Clean Sign-In Column */}
          <div className="flex flex-col justify-between p-8 sm:p-10 lg:col-span-5">
            <div>
              <div className="flex items-center gap-2.5">
                <BrandMark size={30} />
                <span className="font-display text-lg font-bold tracking-tight text-gray-900">
                  VK Office Desk
                </span>
              </div>

              <h1 className="mt-10 text-2xl font-bold leading-tight tracking-tight text-gray-900 sm:text-3xl">
                Daily office operations for Value Konnect.
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-gray-600">
                A standalone desk for coordinating hub tasks, attendance, weekly reports, shared schedules, inventory, and office records.
              </p>

              <div className="mt-8 space-y-3 border-t border-gray-100 pt-6 text-sm text-gray-700">
                <div className="flex items-center gap-2.5">
                  <CheckSquare className="h-4 w-4 shrink-0 text-blue-600" />
                  <span>Assign tasks and track completion evidence</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>Daily check-in, leave logs, and weekly reports</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <FolderArchive className="h-4 w-4 shrink-0 text-orange-600" />
                  <span>Office records with readiness checklists</span>
                </div>
              </div>
            </div>

            <div className="mt-10">
              {error && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-sm text-orange-900"
                >
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="flex w-full items-center justify-center gap-2.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" />
                {signingIn ? 'Signing in…' : 'Sign in with Google'}
              </button>

              <button
                type="button"
                onClick={onEnterPreview}
                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100"
              >
                Explore with sample preview data
                <ArrowRight className="h-4 w-4" />
              </button>

              <p className="mt-4 text-xs text-gray-500">
                Standalone workspace · Separate authentication, database, and file storage.
              </p>
            </div>
          </div>

          {/* Right: Editorial Workspace Image */}
          <div className="relative hidden min-h-[420px] bg-gray-200 lg:col-span-7 lg:block">
            <img
              src="/src/assets/images/vk_hub_workspace_1797979888902.jpg"
              alt="Value Konnect Innovation Hub collaborative office workspace"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-gray-900/75 via-gray-900/15 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-8 text-white">
              <p className="text-xs font-medium tracking-wide text-gray-200">
                Value Konnect Innovation Hub
              </p>
              <p className="mt-1 max-w-md text-lg font-semibold leading-snug">
                Keep daily hub coordination clear, calm, and accountable for the whole team.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
