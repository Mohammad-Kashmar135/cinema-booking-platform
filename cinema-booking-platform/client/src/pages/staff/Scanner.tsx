import jsQR from 'jsqr';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../app/toast';
import { api, deviceId } from '../../lib/api';
import { dateTime, localized, movieTitle, time } from '../../lib/format';

type Result = 'VALID' | 'ALREADY_USED' | 'INVALID' | 'CANCELLED' | 'NOT_TODAY' | 'OFFLINE_CONFLICT';

interface ScanView {
  result: Result;
  offline?: boolean;
  seat?: string;
  movie?: string;
  startsAt?: string;
  hall?: string;
  level?: string;
  row?: string;
  bookingNumber?: string;
  customerName?: string;
  seats?: string[];
  paymentMethod?: string | null;
  previousUse?: { usedAt: string | null; deviceId: string | null; employee?: string | null };
  at: number;
}

/**
 * Two short programmatic tones via the Web Audio API — no audio files shipped. A rising
 * two-note chime for a valid scan, a lower buzzing double-note for a rejected one.
 */
function playChime(ok: boolean) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = ok ? [880, 1318.5] : [220, 174.6];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = ok ? 'sine' : 'square';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.12);
    });
    setTimeout(() => void ctx.close(), 400);
  } catch {
    /* Web Audio unavailable — silent fallback */
  }
}

interface ManifestEntry {
  hash: string;
  status: string;
  bookingNumber: string;
  movie: string;
  movieAr: string | null;
  startsAt: string;
  endsAt: string;
  hall: { nameEn: string; nameAr: string };
  level: { nameEn: string; nameAr: string };
  row: string;
  seat: string;
}

interface QueuedScan {
  clientScanId: string;
  payload: string;
  scannedAt: string;
}

const QUEUE_KEY = 'cb.scanQueue';
const MANIFEST_KEY = 'cb.scanManifest';
const LOCAL_USED_KEY = 'cb.scanUsedLocal';

const load = <T,>(k: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? '') as T;
  } catch {
    return fallback;
  }
};
const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full */
  }
};

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

export default function ScannerPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const lastPayload = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const busy = useRef(false);
  const [running, setRunning] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [view, setView] = useState<ScanView | null>(null);
  const [history, setHistory] = useState<ScanView[]>([]);
  const [queue, setQueue] = useState<QueuedScan[]>(() => load(QUEUE_KEY, []));
  const [manifest, setManifest] = useState<{ at: string; tickets: ManifestEntry[] } | null>(() => load(MANIFEST_KEY, null));
  const [manual, setManual] = useState('');
  const [syncReport, setSyncReport] = useState<{ processed: number; conflicts: number } | null>(null);
  const device = deviceId();

  const ar = i18n.language === 'ar';

  const refreshManifest = useCallback(async () => {
    try {
      const m = await api.get<{ generatedAt: string; tickets: ManifestEntry[] }>('/scanner/manifest');
      const value = { at: m.generatedAt, tickets: m.tickets };
      setManifest(value);
      save(MANIFEST_KEY, value);
    } catch {
      /* offline — keep the cached manifest */
    }
  }, []);

  const sync = useCallback(async () => {
    const pending = load<QueuedScan[]>(QUEUE_KEY, []);
    if (!pending.length) return;
    try {
      const res = await api.post<{ processed: number; conflicts: number }>('/scanner/sync', { deviceId: device, scans: pending });
      save(QUEUE_KEY, []);
      setQueue([]);
      setSyncReport({ processed: res.processed, conflicts: res.conflicts });
      if (res.conflicts) toast.show(t('scanner.conflictsFound', { count: res.conflicts }), 'error');
      else toast.show(t('scanner.synced', { count: res.processed }), 'ok');
      save(LOCAL_USED_KEY, []);
    } catch {
      /* still offline */
    }
  }, [device, t, toast]);

  useEffect(() => {
    void refreshManifest();
    const id = setInterval(() => void refreshManifest(), 10 * 60_000);
    const on = () => {
      setOnline(true);
      void sync();
      void refreshManifest();
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    void sync();
    return () => {
      clearInterval(id);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [refreshManifest, sync]);

  const show = useCallback((v: ScanView) => {
    setView(v);
    setHistory((h) => [v, ...h].slice(0, 10));
    const ok = v.result === 'VALID';
    if ('vibrate' in navigator) navigator.vibrate(ok ? [100] : [50, 50, 50]);
    playChime(ok);
  }, []);

  /** Offline validation against the hashed manifest; the scan is queued for later sync. */
  const offlineScan = useCallback(
    async (payload: string) => {
      const clientScanId = `${device}-${crypto.randomUUID().slice(0, 12)}`;
      const scannedAt = new Date().toISOString();
      const nextQueue = [...load<QueuedScan[]>(QUEUE_KEY, []), { clientScanId, payload, scannedAt }];
      save(QUEUE_KEY, nextQueue);
      setQueue(nextQueue);
      const token = payload.startsWith('CBT1:') ? payload.slice(5) : payload;
      const hash = await sha256Hex(token);
      const entry = manifest?.tickets.find((x) => x.hash === hash);
      const usedLocal = load<string[]>(LOCAL_USED_KEY, []);
      let result: Result = 'INVALID';
      if (entry) {
        if (entry.status === 'CANCELLED') result = 'CANCELLED';
        else if (entry.status === 'USED' || usedLocal.includes(hash)) result = 'ALREADY_USED';
        else {
          result = 'VALID';
          save(LOCAL_USED_KEY, [...usedLocal, hash]);
        }
      }
      show({
        result,
        offline: true,
        seat: entry?.seat,
        movie: entry ? (ar ? entry.movieAr || entry.movie : entry.movie) : undefined,
        startsAt: entry?.startsAt,
        hall: entry ? (ar ? entry.hall.nameAr : entry.hall.nameEn) : undefined,
        level: entry ? (ar ? entry.level.nameAr : entry.level.nameEn) : undefined,
        row: entry?.row,
        bookingNumber: entry?.bookingNumber,
        at: Date.now(),
      });
    },
    [ar, device, manifest, show],
  );

  const handle = useCallback(
    async (payload: string) => {
      const now = Date.now();
      if (busy.current) return;
      if (payload === lastPayload.current.value && now - lastPayload.current.at < 3500) return;
      lastPayload.current = { value: payload, at: now };
      busy.current = true;
      try {
        if (!navigator.onLine) return await offlineScan(payload);
        const clientScanId = `${device}-${crypto.randomUUID().slice(0, 12)}`;
        const r = await api.post<{
          result: Result;
          ticket?: { seat: string; movie: { title: string; titleAr: string | null }; showtime: { startsAt: string }; hall: { nameEn: string; nameAr: string }; level: { nameEn: string; nameAr: string }; row: { code: string } };
          booking?: { bookingNumber: string; customerName: string; seats: string[]; paymentMethod: string | null };
          previousUse?: ScanView['previousUse'];
        }>('/scanner/scan', { payload, deviceId: device, clientScanId });
        show({
          result: r.result,
          seat: r.ticket?.seat,
          movie: r.ticket ? movieTitle(r.ticket.movie) : undefined,
          startsAt: r.ticket?.showtime.startsAt,
          hall: r.ticket ? localized(r.ticket.hall, 'name') : undefined,
          level: r.ticket ? localized(r.ticket.level, 'name') : undefined,
          row: r.ticket?.row.code,
          bookingNumber: r.booking?.bookingNumber,
          customerName: r.booking?.customerName,
          seats: r.booking?.seats,
          paymentMethod: r.booking?.paymentMethod,
          previousUse: r.previousUse,
          at: Date.now(),
        });
      } catch (e) {
        if (e instanceof TypeError) {
          setOnline(false);
          await offlineScan(payload);
        } else toast.error(e);
      } finally {
        busy.current = false;
      }
    },
    [device, offlineScan, show, toast],
  );

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((tr) => tr.stop());
    stream.current = null;
    setRunning(false);
  }, []);

  const start = async () => {
    setCamError(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      stream.current = s;
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play();
      }
      setRunning(true);
    } catch {
      setCamError(t('scanner.cameraError'));
    }
  };

  // Continuous scanning loop — stays on this page between tickets.
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = 0;
    const W = window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector };
    const detector = W.BarcodeDetector ? new W.BarcodeDetector({ formats: ['qr_code'] }) : null;
    const tick = async (ts: number) => {
      raf = requestAnimationFrame(tick);
      if (ts - last < 160 || !video.current || video.current.readyState < 2 || busy.current) return;
      last = ts;
      try {
        if (detector) {
          const codes = await detector.detect(video.current);
          if (codes[0]?.rawValue) void handle(codes[0].rawValue);
          return;
        }
        const c = canvas.current!;
        const vw = video.current.videoWidth;
        const vh = video.current.videoHeight;
        const scale = Math.min(1, 640 / Math.max(vw, vh));
        c.width = Math.floor(vw * scale);
        c.height = Math.floor(vh * scale);
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(video.current, 0, 0, c.width, c.height);
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) void handle(code.data);
      } catch {
        /* frame not ready */
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, handle]);

  useEffect(() => stop, [stop]);

  return (
    <main className="container">
      <div className="page-head">
        <h1>{t('scanner.title')}</h1>
        <div className="row">
          <span className={`badge ${online ? 'ok' : 'danger'}`}>{online ? t('scanner.online') : t('scanner.offline')}</span>
          <span className="badge">{t('scanner.device', { id: device })}</span>
        </div>
      </div>
      {!online && <div className="alert danger" style={{ marginBlockEnd: '1rem' }}>{t('scanner.offlineWarning')}</div>}
      {queue.length > 0 && (
        <div className="alert warn row between" style={{ marginBlockEnd: '1rem' }}>
          <span>{t('scanner.queued', { count: queue.length })}</span>
          <button className="btn sm" onClick={() => void sync()} disabled={!online}>
            {t('scanner.syncNow')}
          </button>
        </div>
      )}
      {syncReport && syncReport.conflicts > 0 && <div className="alert danger" style={{ marginBlockEnd: '1rem' }}>{t('scanner.conflictsFound', { count: syncReport.conflicts })}</div>}
      <div className="grid-2">
        <section className={`stack scanner-pane ${running ? 'is-live' : ''}`}>
          <div className="scanner-view">
            <video ref={video} playsInline muted />
            {running && <div className="scanner-frame" aria-hidden="true" />}
            <canvas ref={canvas} hidden />
          </div>
          <div className="scanner-controls">
            {camError && <div className="alert danger">{camError}</div>}
            <div className="row">
              {running ? (
                <button className="btn" onClick={stop}>
                  {t('scanner.stop')}
                </button>
              ) : (
                <button className="btn primary lg" onClick={start}>
                  {t('scanner.start')}
                </button>
              )}
              <span className="faint">{manifest ? t('scanner.manifest', { count: manifest.tickets.length, at: time(manifest.at) }) : t('scanner.noManifest')}</span>
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (manual.trim()) void handle(manual.trim());
                setManual('');
              }}
            >
              <input className="input ltr" style={{ flex: 1 }} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="CBT1:…" aria-label={t('scanner.manual')} />
              <button className="btn">{t('scanner.check')}</button>
            </form>
          </div>
        </section>
        <section className="stack">
          {view ? (
            <div className={`scan-result ${view.result}`} aria-live="assertive">
              <h2>{view.result === 'VALID' ? '🎬 ' : '❌ '}{t(`scanResult.${view.result}`)}</h2>
              {view.result !== 'VALID' && <p className="muted">{t(`scanner.reason.${view.result}`)}</p>}
              {view.offline && <p className="muted">{t('scanner.offlineResult')}</p>}
              {view.seat && (
                <dl className="kv">
                  <dt>🎫 {t('ticket.seat')}</dt>
                  <dd>
                    <strong className="ltr" style={{ fontSize: '1.6rem' }}>
                      {view.seat}
                    </strong>
                  </dd>
                  <dt>🎬 {t('booking.movie')}</dt>
                  <dd>{view.movie}</dd>
                  <dt>📅 {t('booking.showtime')}</dt>
                  <dd>{dateTime(view.startsAt)}</dd>
                  <dt>🏛️ {t('ticket.hall')}</dt>
                  <dd>
                    {view.hall} — {view.level} — {view.row}
                  </dd>
                  <dt>{t('booking.number')}</dt>
                  <dd className="ltr">{view.bookingNumber}</dd>
                  {view.customerName && (
                    <>
                      <dt>👤 {t('admin.customer')}</dt>
                      <dd>{view.customerName}</dd>
                    </>
                  )}
                  {view.seats && (
                    <>
                      <dt>{t('booking.seats')}</dt>
                      <dd className="ltr">{view.seats.join(', ')}</dd>
                    </>
                  )}
                  {view.paymentMethod && (
                    <>
                      <dt>💳 {t('fields.paymentMethod')}</dt>
                      <dd>{t(`payment.${view.paymentMethod}`, view.paymentMethod)}</dd>
                    </>
                  )}
                </dl>
              )}
              {view.previousUse && (
                <p style={{ marginBlockStart: '0.75rem' }}>
                  ⏰ {t('scanner.previousUse', { at: dateTime(view.previousUse.usedAt), device: view.previousUse.deviceId ?? '—', employee: view.previousUse.employee ?? '—' })}
                </p>
              )}
            </div>
          ) : (
            <div className="panel muted">{t('scanner.waiting')}</div>
          )}
          {history.length > 0 && (
            <div className="panel">
              <h4>{t('scanner.recent')}</h4>
              {history.map((h) => (
                <div key={h.at} className="row between">
                  <span>{h.result === 'VALID' ? '🎬' : '❌'} {h.movie ?? '—'}</span>
                  <span className="ltr">{h.seat ?? '—'}</span>
                  <span className="muted">{t(`scanResult.${h.result}`)}</span>
                  <small className="faint">{time(new Date(h.at))}</small>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
