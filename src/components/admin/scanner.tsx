"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Camera, CameraOff, CheckCircle2, Package, ScanLine, XCircle } from "lucide-react";
import { scanApply, scanLookup } from "@/actions/scan";
import { SCAN_EVENTS, SCAN_LABEL, type ScanEvent } from "@/lib/scan-events";
import type { ScanOrder } from "@/lib/scan";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Log = { at: number; ok: boolean; text: string };
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

const detectorCtor = () => (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;

/** Short beep + vibration so staff know a scan worked without looking at the screen. */
function feedback(ok: boolean) {
  try { navigator.vibrate?.(ok ? 60 : [80, 60, 80]); } catch { /* not supported */ }
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = ok ? 1400 : 300;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.3));
  } catch { /* no audio */ }
}

export function Scanner({ canUpdate }: { canUpdate: boolean }) {
  const [code, setCode] = useState("");
  const [order, setOrder] = useState<ScanOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState<ScanEvent | "">("");
  const [log, setLog] = useState<Log[]>([]);
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  const addLog = (ok: boolean, text: string) => setLog((l) => [{ at: Date.now(), ok, text }, ...l].slice(0, 30));

  const apply = useCallback(async (o: ScanOrder, event: ScanEvent) => {
    const res = await scanApply(o.id, event);
    feedback(res.ok);
    addLog(res.ok, res.ok ? res.message : res.error);
    if (!res.ok) { setError(res.error); return; }
    const again = await scanLookup(o.order_number);
    if (again.ok) setOrder(again.order);
  }, []);

  const handle = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy.current) return;
    // The camera sees the same code many times a second: ignore repeats for 3 s.
    if (last.current.code === text && Date.now() - last.current.at < 3000) return;
    last.current = { code: text, at: Date.now() };
    busy.current = true;
    setError(null);
    try {
      const res = await scanLookup(text);
      if (!res.ok) { feedback(false); setOrder(null); setError(res.error); addLog(false, res.error); return; }
      setOrder(res.order);
      if (auto && canUpdate) await apply(res.order, auto);
      else feedback(true);
    } finally {
      busy.current = false;
      setCode("");
      inputRef.current?.focus();
    }
  }, [auto, canUpdate, apply]);

  // Camera scanning with the browser's built-in barcode reader (Chrome on Android and most desktops).
  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    const detector = new (detectorCtor()!)({ formats: ["code_128", "qr_code"] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        timer = setInterval(async () => {
          if (!videoRef.current || busy.current) return;
          const found = await detector.detect(videoRef.current).catch(() => []);
          if (found[0]?.rawValue) start(() => handle(found[0].rawValue));
        }, 350);
      } catch {
        setCameraError("Camera not available. Allow camera access, or use a USB scanner / type the order number.");
        setCamera(false);
      }
    })();
    return () => { if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera, handle]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <section className="rounded-2xl border border-border bg-surface p-5">
          <form onSubmit={(e) => { e.preventDefault(); start(() => handle(code)); }} className="flex gap-2">
            <div className="relative flex-1">
              <ScanLine className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input ref={inputRef} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan or type an order number, e.g. HF-100337"
                className="h-12 w-full rounded-full border border-border-strong bg-surface pl-11 pr-4 text-base outline-none focus:border-foreground" />
            </div>
            <Button type="submit" size="lg" loading={pending}>Find</Button>
            <Button type="button" size="lg" variant={camera ? "primary" : "secondary"} onClick={() => {
              if (!camera && !detectorCtor()) { setCameraError("This browser can't read barcodes from the camera. Use Chrome on Android, the Herufi Admin app, or a USB scanner."); return; }
              setCameraError(null); setCamera((c) => !c);
            }} aria-label={camera ? "Stop camera" : "Use camera"}>
              {camera ? <CameraOff className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
            </Button>
          </form>
          {camera && <video ref={videoRef} muted playsInline className="mt-4 aspect-video w-full rounded-xl bg-black object-cover" />}
          {cameraError && <p className="mt-3 text-sm text-sale">{cameraError}</p>}

          {canUpdate && (
            <div className="mt-4">
              <p className="text-sm font-medium">Fast mode: apply this step to every scan</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(["", ...SCAN_EVENTS] as const).map((e) => (
                  <button key={e || "off"} type="button" onClick={() => { setAuto(e); inputRef.current?.focus(); }}
                    className={cn("rounded-full border px-3.5 py-1.5 text-sm", auto === e ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>
                    {e ? SCAN_LABEL[e] : "Off: just look up"}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {error && <p className="flex items-start gap-2 rounded-2xl border border-sale bg-sale-soft p-4 text-base font-semibold text-sale"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" /> {error}</p>}

        {order && (
          <section className="rounded-2xl border border-foreground bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <Link href={`/admin/orders/${order.id}`} className="text-2xl font-semibold hover:underline">{order.order_number}</Link>
                <p className="mt-1 text-muted">{order.customer}{order.phone ? ` · ${order.phone}` : ""}{order.place ? ` · ${order.place}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-semibold uppercase">
                <span className="rounded-full bg-foreground px-2.5 py-1 text-background">{order.status}</span>
                <span className="rounded-full border border-border-strong px-2.5 py-1">{order.delivery_method}</span>
                {order.payment_status !== "paid" && <span className="rounded-full bg-sale px-2.5 py-1 text-white">Not paid</span>}
                {order.payment_plan === "deposit" && order.balance_status !== "paid" && <span className="rounded-full bg-sale px-2.5 py-1 text-white">Balance unpaid</span>}
              </div>
            </div>
            <ul className="mt-4 divide-y divide-border rounded-xl border border-border text-sm">
              {order.items.map((i, n) => (
                <li key={n} className="flex justify-between gap-3 px-3 py-2"><span><Package className="mr-2 inline h-4 w-4 text-muted" />{i.name}{i.variant ? <span className="text-muted"> · {i.variant}</span> : null}</span><span className="font-semibold tabular-nums">×{i.quantity}</span></li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-muted">{order.units} units in {order.lines} line{order.lines === 1 ? "" : "s"}</p>
            {canUpdate && (
              order.next.length ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {order.next.map((e) => <Button key={e} onClick={() => start(() => apply(order, e))} loading={pending}>{SCAN_LABEL[e]}</Button>)}
                </div>
              ) : <p className="mt-4 text-sm text-muted">No steps apply to this order now.</p>
            )}
            {order.tracking.length > 0 && (
              <ol className="mt-5 space-y-1 border-t border-border pt-4 text-sm">
                {order.tracking.map((t, n) => <li key={n} className="flex justify-between gap-3"><span>{SCAN_LABEL[t.event]}</span><span className="text-muted">{new Date(t.created_at).toLocaleString("en-GB", { timeZone: "Africa/Dar_es_Salaam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></li>)}
              </ol>
            )}
          </section>
        )}
      </div>

      <aside className="rounded-2xl border border-border bg-surface p-5 lg:sticky lg:top-6 lg:self-start">
        <h2 className="font-semibold">This session</h2>
        {log.length ? (
          <ul className="mt-3 space-y-2 text-sm">
            {log.map((l) => (
              <li key={l.at} className="flex gap-2">{l.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-sale" />}<span>{l.text}</span></li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-muted">Scans you make appear here.</p>}
      </aside>
    </div>
  );
}
