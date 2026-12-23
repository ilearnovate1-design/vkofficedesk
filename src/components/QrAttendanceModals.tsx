import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CheckCircle2, Printer, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import type { CurrentUserContext, QrAttendanceToken } from '../types';
import {
  decodeQrFromImageFile,
  encodeQrPayload,
  formatCountdown,
  generateRandomTokenId,
  generateShortCode,
  parseQrPayload,
  renderQrDataUrl,
} from '../lib/qrUtils';
import { todayISO } from '../lib/dateUtils';
import {
  createOfficeQrToken,
  deactivateOfficeQrToken,
  verifyAndRecordQrAttendance,
} from '../lib/workspaceData';
import { formatFriendlyFirebaseError } from '../lib/firebase';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface OfficeQrDeskModalProps {
  open: boolean;
  onClose: () => void;
  user: CurrentUserContext;
  activeToken: QrAttendanceToken | null;
  onTokenChange: (token: QrAttendanceToken | null) => void;
}

export function OfficeQrDeskModal({
  open,
  onClose,
  user,
  activeToken,
  onTokenChange,
}: OfficeQrDeskModalProps) {
  const { showToast } = useToast();
  const [ttlMinutes, setTtlMinutes] = useState(15);
  const [label, setLabel] = useState('Main Office Reception');
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!activeToken || !activeToken.isActive) {
      setQrImageUrl('');
      return;
    }
    const payload = encodeQrPayload(activeToken.id, activeToken.date, activeToken.expiresAtMs);
    renderQrDataUrl(payload, 280)
      .then(setQrImageUrl)
      .catch(() => setQrImageUrl(''));
  }, [activeToken]);

  const isExpired = Boolean(activeToken && activeToken.expiresAtMs <= nowMs);

  const handleGenerate = async () => {
    setBusy(true);
    try {
      if (user.isPreviewMode) {
        const previewToken: QrAttendanceToken = {
          id: generateRandomTokenId(),
          date: todayISO(),
          shortCode: generateShortCode(),
          expiresAtMs: Date.now() + ttlMinutes * 60 * 1000,
          isActive: true,
          label: label.trim() || 'Main Office Reception',
          createdBy: user.uid,
          createdByName: user.displayName,
        };
        onTokenChange(previewToken);
        showToast('Preview office QR code generated.');
      } else {
        const created = await createOfficeQrToken(user, ttlMinutes, label);
        onTokenChange(created);
        showToast('Fresh office QR code generated. Previous codes were invalidated.');
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async () => {
    if (!activeToken) return;
    setBusy(true);
    try {
      if (!user.isPreviewMode) {
        await deactivateOfficeQrToken(activeToken.id);
      }
      onTokenChange(null);
      showToast('Office QR code deactivated.');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Office attendance QR code"
      subtitle="Display this rotating code at reception so staff can scan to clock in and out."
      size="md"
    >
      <div className="space-y-5">
        <div className="no-print grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-7">
            <label htmlFor="qr-desk-label" className="block text-xs font-medium text-gray-600">
              Location label
            </label>
            <input
              id="qr-desk-label"
              value={label}
              maxLength={60}
              onChange={(e) => setLabel(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-5">
            <label htmlFor="qr-ttl" className="block text-xs font-medium text-gray-600">
              Valid for
            </label>
            <select
              id="qr-ttl"
              value={ttlMinutes}
              onChange={(e) => setTtlMinutes(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>1 hour</option>
              <option value={120}>2 hours</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col items-center rounded-xl border border-gray-200 bg-gray-50 px-6 py-6 text-center">
          {activeToken && activeToken.isActive && qrImageUrl ? (
            <>
              <div className={`rounded-xl border border-gray-200 bg-white p-3 ${isExpired ? 'opacity-40 grayscale' : ''}`}>
                <img
                  src={qrImageUrl}
                  alt="Office attendance QR code"
                  className="h-56 w-56 object-contain"
                />
              </div>
              <p className="mt-4 text-sm font-semibold text-gray-900">{activeToken.label}</p>
              <p className="mt-1 text-xs text-gray-600">
                Backup verification code:{' '}
                <span className="font-mono text-sm font-semibold tracking-wider text-gray-900">
                  {activeToken.shortCode}
                </span>
              </p>
              <p
                className={`mt-2 font-mono text-xs tabular-nums ${
                  isExpired ? 'font-semibold text-orange-700' : 'text-blue-700'
                }`}
              >
                {isExpired
                  ? 'Expired — rotate to generate a fresh code'
                  : `Expires in ${formatCountdown(activeToken.expiresAtMs, nowMs)}`}
              </p>
            </>
          ) : (
            <div className="py-6">
              <ShieldCheck className="mx-auto h-8 w-8 text-gray-400" />
              <p className="mt-2 text-sm font-medium text-gray-900">No active office QR code</p>
              <p className="mt-1 text-xs text-gray-500">
                Generate a time-limited code to enable verified QR clock-ins.
              </p>
            </div>
          )}
        </div>

        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {activeToken && (
              <>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDeactivate}
                  className="rounded-lg border border-orange-200 px-3 py-2 text-xs font-medium text-orange-700 hover:bg-orange-50 disabled:opacity-50"
                >
                  Disable code
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleGenerate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
            {activeToken ? 'Rotate QR code' : 'Generate QR code'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface QrScanModalProps {
  open: boolean;
  onClose: () => void;
  user: CurrentUserContext;
  mode: 'in' | 'out';
  activePreviewToken: QrAttendanceToken | null;
  onVerified: (result: { mode: 'in' | 'out'; time: string; tokenId: string; label: string }) => void;
}

export function QrScanModal({
  open,
  onClose,
  user,
  mode,
  activePreviewToken,
  onVerified,
}: QrScanModalProps) {
  const { showToast } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [shortCode, setShortCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const verifyingRef = useRef(false);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setVerifyError(null);
      setCameraError(null);
      setSuccessMsg(null);
      setShortCode('');
      verifyingRef.current = false;
    }
    return () => stopCamera();
  }, [open]);

  const verifyPayload = async (lookup: { tokenId?: string; shortCode?: string }) => {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setBusy(true);
    setVerifyError(null);

    try {
      if (user.isPreviewMode) {
        const today = todayISO();
        const matchesToken =
          lookup.tokenId &&
          activePreviewToken &&
          activePreviewToken.isActive &&
          activePreviewToken.id === lookup.tokenId &&
          activePreviewToken.date === today &&
          activePreviewToken.expiresAtMs >= Date.now();
        const matchesCode =
          lookup.shortCode &&
          activePreviewToken &&
          activePreviewToken.isActive &&
          activePreviewToken.shortCode === lookup.shortCode.trim().toUpperCase() &&
          activePreviewToken.date === today &&
          activePreviewToken.expiresAtMs >= Date.now();

        if (!matchesToken && !matchesCode) {
          throw new Error(
            activePreviewToken
              ? 'Code did not match or has expired. Generate a fresh code via "Office QR".'
              : 'No active office QR code in preview yet. Open "Office QR" to generate one first.',
          );
        }
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        stopCamera();
        setSuccessMsg(`Verified at ${activePreviewToken!.label} · Clock-${mode} recorded at ${time}.`);
        onVerified({ mode, time, tokenId: activePreviewToken!.id, label: activePreviewToken!.label });
        showToast(`QR scan verified — clocked ${mode} at ${time} (sample preview).`);
      } else {
        const res = await verifyAndRecordQrAttendance(user, mode, lookup);
        stopCamera();
        setSuccessMsg(`Verified at ${res.label} · Clock-${mode} recorded at ${res.time}.`);
        onVerified({ mode, time: res.time, tokenId: lookup.tokenId || 'code', label: res.label });
        showToast(`QR scan verified — clocked ${mode} at ${res.time}.`);
      }
    } catch (err) {
      setVerifyError(formatFriendlyFirebaseError(err));
      verifyingRef.current = false;
    } finally {
      setBusy(false);
    }
  };

  const handleDecodedString = (raw: string) => {
    const parsed = parseQrPayload(raw);
    if (!parsed) {
      setVerifyError('That QR code is not a valid VK Office Desk attendance code.');
      return;
    }
    if (parsed.d !== todayISO()) {
      setVerifyError('That QR code is from another date and cannot be used today.');
      return;
    }
    if (parsed.exp < Date.now()) {
      setVerifyError('That QR code has expired. Please scan the current code at reception.');
      return;
    }
    verifyPayload({ tokenId: parsed.t });
  };

  const scanLoop = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || verifyingRef.current) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) {
          handleDecodedString(code.data);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanLoop);
  };

  const startCamera = async () => {
    setCameraError(null);
    setVerifyError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not available on this device. Upload a QR photo or enter the backup code.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          rafRef.current = requestAnimationFrame(scanLoop);
        }
      }, 60);
    } catch {
      setCameraError('Camera permission was denied. You can upload a photo of the QR code or enter the desk code below.');
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setVerifyError(null);
    try {
      const raw = await decodeQrFromImageFile(file);
      if (!raw) {
        setVerifyError('No QR code was detected in that image. Try a clearer photo or enter the backup code.');
        return;
      }
      handleDecodedString(raw);
    } catch (err) {
      setVerifyError(formatFriendlyFirebaseError(err));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'in' ? 'Scan QR to clock in' : 'Scan QR to clock out'}
      subtitle="The system verifies the office QR token before recording your attendance."
      size="sm"
    >
      {successMsg ? (
        <div className="py-4 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-blue-600" />
          <p className="mt-3 text-sm font-semibold text-gray-900">Attendance verified</p>
          <p className="mt-1 text-sm text-gray-600">{successMsg}</p>
          <button
            type="button"
            onClick={onClose}
            className="mt-5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Done
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {verifyError && (
            <div role="alert" className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-900">
              {verifyError}
            </div>
          )}

          {/* Camera Viewport */}
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-gray-900 text-center">
            {cameraActive ? (
              <div className="relative aspect-square w-full max-h-64 bg-black">
                <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
                <canvas ref={canvasRef} className="hidden" />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center px-4 py-8 text-gray-200">
                <Camera className="h-7 w-7 text-gray-400" />
                <button
                  type="button"
                  onClick={startCamera}
                  className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  Open camera scanner
                </button>
                {cameraError && (
                  <p className="mt-2.5 text-xs text-amber-200">{cameraError}</p>
                )}
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-100">
            <Upload className="h-3.5 w-3.5 text-gray-500" />
            Or verify using a QR photo
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => handleFileUpload(e.target.files?.[0] || null)}
            />
          </label>

          {/* Backup Code Verification */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (shortCode.trim()) verifyPayload({ shortCode });
            }}
            className="border-t border-gray-100 pt-3"
          >
            <label htmlFor="qr-short-code" className="block text-xs font-medium text-gray-600">
              No camera? Enter the desk verification code
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="qr-short-code"
                value={shortCode}
                onChange={(e) => setShortCode(e.target.value.toUpperCase())}
                placeholder="e.g. K7M-4PX"
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm uppercase tracking-wider"
              />
              <button
                type="submit"
                disabled={busy || !shortCode.trim()}
                className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50"
              >
                {busy ? 'Checking…' : 'Verify'}
              </button>
            </div>
          </form>
        </div>
      )}
    </Modal>
  );
}
