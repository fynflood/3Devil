import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { backfillFilament } from "./filamentBackfill";
import { enabledSlicers, mainSlicer } from "./slicers";
import type { Store } from "./store";
import type { Job, JobItem, Part, PrinterConfig, PrinterKind, PrinterReport, PrinterStatus, Project, Settings, SlicerId } from "./types";

export const ACTIVE_STATES = new Set(["PREPARE", "SLICING", "RUNNING", "PAUSE", "ATTENTION"]);

export const STATE_LABELS: Record<string, string> = {
  IDLE: "Idle",
  PREPARE: "Preparing",
  SLICING: "Slicing",
  RUNNING: "Printing",
  PAUSE: "Paused",
  FINISH: "Finished",
  FAILED: "Failed",
  // Prusa only.
  ATTENTION: "Needs attention",
  BUSY: "Busy",
  ERROR: "Error",
};

/** Filament types OrcaSlicer may name a print after, with variants like `PLA-CF`. */
const FILAMENT = "(?:pla|petg|pet|abs|asa|tpu|pa|pc|pp|pps|pva|hips|bvoh|pctg)(?:[-+][a-z0-9]+)*";
const ORCA_SUFFIX = new RegExp(`_${FILAMENT}_(?=\\d)(?:\\d+d)?(?:\\d+h)?(?:\\d+m)?(?:\\d+s)?$`);

/**
 * Comparable form of a print or part name. Drops the file extension and the
 * settings slicers add by default, as in `Wall_A_0.4n_0.2mm_PLA_MK4S_1h2m.bgcode`
 * (PrusaSlicer) or `Wall_A_PLA_1h2m.gcode` (OrcaSlicer).
 */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.(gcode\.3mf|3mf|stl|obj|bgcode|gcode|ctb|goo)$/, "")
    .replace(/_\d+(\.\d+)?n_\d+(\.\d+)?mm_.*$/, "")
    .replace(ORCA_SUFFIX, "")
    .replace(/[^a-z0-9]+/g, "");

/**
 * Tests names against a print's. Bambu Studio names a plate after everything on
 * it, one entry per copy, as in `Clip.stl + Clip.stl + Wall.stl`, and the printer
 * cuts the result to 100 characters ending in `...`. An entry cut short could be
 * the start of anything, so it only counts if it's the whole name.
 */
export function printNameTest(subtask: string) {
  const pieces = subtask.split(" + ");
  const cut = pieces[pieces.length - 1].endsWith("...") ? pieces.pop()! : "";
  const keys = new Set([subtask, ...pieces].map(norm));
  const start = pieces.length ? "" : norm(cut.slice(0, -3).replace(/\.[a-z0-9]{0,8}$/i, ""));
  return (name: string) => {
    const key = norm(name);
    return !!key && (keys.has(key) || (!!start && key.startsWith(start)));
  };
}

/** Identifies one run of a print, so a reprint of the same file counts separately. */
const runKey = (r: PrinterReport) => r.job_id ?? r.gcode_start_time;

export interface PrintMatch {
  project: Project;
  part: Part;
  job?: Job;
}

/** The job already tracking this printer's current print, if any. */
export function linkedJob(projects: Project[], printerId: string, report: PrinterReport) {
  for (const project of projects) {
    for (const job of project.jobs) {
      const link = job.printer;
      if (link?.printerId === printerId && link.subtask === report.subtask_name) {
        if (link.runId && report.job_id && link.runId !== report.job_id) continue;
        if (job.status === "queued" || !ACTIVE_STATES.has(report.gcode_state ?? "")) return { project, job };
      }
    }
  }
  return null;
}

/**
 * The lines of a job a print is making. A job already tied to the print is all
 * of it. One still waiting can hold more than one print's worth of parts, so a
 * print named after parts is just those parts; only a print named after the
 * job itself is taken to be all of it.
 */
export function itemsInPrint(project: Project, job: Job, subtask: string): JobItem[] {
  if (job.printer?.subtask === subtask) return job.items;
  const matches = printNameTest(subtask);
  const named = job.items.filter((it) => matches(project.parts.find((p) => p.id === it.partId)?.name ?? ""));
  return named.length ? named : job.items;
}

/**
 * The copies of each part on a plate, from its object names, or null if none
 * of them is a part. Where parts share a name, one already in the job comes
 * first, then one waiting in the queue, one from a folder the job's parts are
 * in, and a visible one.
 */
export function countPlate(project: Project, job: Job, objects: string[]): JobItem[] | null {
  const hidden = new Set(project.hiddenGroups);
  const inJob = new Set(job.items.map((it) => it.partId));
  const waiting = new Set(
    project.jobs.filter((j) => j.status === "queued" && !j.printer).flatMap((j) => j.items.map((it) => it.partId)),
  );
  const groups = new Set(project.parts.filter((p) => inJob.has(p.id)).map((p) => p.group));
  const rank = (p: Part) =>
    inJob.has(p.id) ? 0 : waiting.has(p.id) ? 1 : groups.has(p.group) ? 2 : hidden.has(p.group) ? 4 : 3;
  const counts = new Map<string, number>();
  for (const name of objects) {
    const key = norm(name);
    const part = project.parts.filter((p) => !p.missing && norm(p.name) === key).sort((a, b) => rank(a) - rank(b))[0];
    if (part) counts.set(part.id, (counts.get(part.id) ?? 0) + 1);
  }
  return counts.size ? [...counts].map(([partId, qty]) => ({ partId, qty })) : null;
}

/** What connected printers are making right now, by job id. */
export function runningJobs(projects: Project[], statuses: Record<string, PrinterStatus>) {
  const running = new Map<string, JobItem[]>();
  for (const { id, connected, print } of Object.values(statuses)) {
    if (!connected || !ACTIVE_STATES.has(print.gcode_state ?? "")) continue;
    const linked = linkedJob(projects, id, print);
    if (linked) running.set(linked.job.id, itemsInPrint(linked.project, linked.job, print.subtask_name ?? ""));
  }
  return running;
}

/** The kinds of printer each slicer makes files for. */
const SLICER_PRINTERS: Record<SlicerId, PrinterKind[]> = {
  bambu: ["bambu"],
  prusa: ["prusa"],
  orca: ["bambu", "prusa", "klipper"],
  chitubox: ["elegoo"],
  lychee: ["elegoo"],
};

/** A job whose parts have gone to a slicer and aren't on a printer yet. */
export const inSlicer = (job: Job) => job.status === "queued" && !job.printer && !!(job.slicer || job.droppedAt);

/**
 * The printer a job in a slicer is waiting for: the one picked for it, else
 * the only printer its slicer could be slicing for.
 */
export function nextPrinter(job: Job, printers: PrinterConfig[]): PrinterConfig | undefined {
  const on = printers.filter((p) => !p.disabled);
  const picked = on.find((p) => p.id === job.nextOn);
  if (picked) return picked;
  const kinds = job.slicer && SLICER_PRINTERS[job.slicer];
  const fits = kinds ? on.filter((p) => kinds.includes(p.kind ?? "bambu")) : on;
  return fits.length === 1 ? fits[0] : undefined;
}

/**
 * The slicers a job's parts can be opened in again: the one they were sent to.
 * Parts dragged in don't say where they went, so those get the slicers that
 * make files for the printer the job is on or waiting for, else all of them.
 */
export function jobSlicers(job: Job, settings: Settings): SlicerId[] {
  if (job.slicer) return [job.slicer];
  const on = enabledSlicers(settings);
  const printers = settings.printers ?? [];
  const printer = job.printer ? printers.find((p) => p.id === job.printer!.printerId) : nextPrinter(job, printers);
  const fits = printer ? on.filter((id) => SLICER_PRINTERS[id].includes(printer.kind ?? "bambu")) : [];
  return fits.length ? fits : on;
}

export interface UpNext {
  project: Project;
  job: Job;
}

/** The jobs in a slicer waiting for each printer, longest-waiting first, by printer id. */
export function upNext(projects: Project[], printers: PrinterConfig[]) {
  const next = new Map<string, UpNext[]>();
  for (const project of projects) {
    for (const job of project.jobs) {
      const printer = inSlicer(job) && nextPrinter(job, printers);
      if (printer) next.set(printer.id, [...(next.get(printer.id) ?? []), { project, job }]);
    }
  }
  const since = (job: Job) => job.droppedAt ?? job.createdAt;
  for (const list of next.values()) list.sort((a, b) => since(a.job) - since(b.job));
  return next;
}

/** Copies of each part in jobs that are in a slicer, waiting for a printer. */
export function nextCounts(project: Project) {
  const m = new Map<string, number>();
  for (const job of project.jobs) {
    if (!inSlicer(job)) continue;
    for (const it of job.items) m.set(it.partId, (m.get(it.partId) ?? 0) + it.qty);
  }
  return m;
}

export interface PartProgress {
  percent: number;
  minutesLeft?: number;
}

/** How far along the print making each part is, by part id. */
export function printProgress(projects: Project[], statuses: Record<string, PrinterStatus>) {
  const progress = new Map<string, PartProgress>();
  for (const { id, connected, print } of Object.values(statuses)) {
    if (!connected || !ACTIVE_STATES.has(print.gcode_state ?? "")) continue;
    const linked = linkedJob(projects, id, print);
    if (!linked) continue;
    for (const it of itemsInPrint(linked.project, linked.job, print.subtask_name ?? "")) {
      progress.set(it.partId, { percent: print.mc_percent ?? 0, minutesLeft: print.mc_remaining_time });
    }
  }
  return progress;
}

/** Copies of each part on a printer right now. */
export function printingCounts(project: Project, running: Map<string, JobItem[]>) {
  const m = new Map<string, number>();
  for (const job of project.jobs) {
    for (const it of running.get(job.id) ?? []) m.set(it.partId, (m.get(it.partId) ?? 0) + it.qty);
  }
  return m;
}

/**
 * Finds what a print is making from the objects on its plate, once its file
 * has been read: the waiting job holding most of them, else the project that
 * has most of them, and of projects with the same names, the one still
 * needing most of them. A print's name can't be trusted for this, as
 * OrcaSlicer names it after the first model loaded, whatever is on the plate now.
 */
function matchPlate(projects: Project[], objects: string[]): PrintMatch | null {
  const keys = [...new Set(objects.map(norm))];
  const onPlate = (p: Part) => !p.missing && keys.includes(norm(p.name));
  // The first object on the plate that's in the list, for naming the print.
  const first = (parts: Part[]) => [...parts].sort((a, b) => keys.indexOf(norm(a.name)) - keys.indexOf(norm(b.name)))[0];
  let job: { match: PrintMatch; score: number } | null = null;
  let project: { match: PrintMatch; score: number; needed: number } | null = null;
  for (const p of [...projects].sort((a, b) => b.updatedAt - a.updatedAt)) {
    for (const j of p.jobs) {
      if (j.status !== "queued" || j.printer) continue;
      const parts = j.items.flatMap((it) => p.parts.find((x) => x.id === it.partId && onPlate(x)) ?? []);
      if (parts.length > (job?.score ?? 0)) job = { match: { project: p, part: first(parts), job: j }, score: parts.length };
    }
    const hidden = new Set(p.hiddenGroups);
    const parts = p.parts.filter((x) => onPlate(x) && !hidden.has(x.group));
    const score = new Set(parts.map((x) => norm(x.name))).size;
    const needed = new Set(parts.filter((x) => x.printed < x.required).map((x) => norm(x.name))).size;
    const better = !project || score > project.score || (score === project.score && needed > project.needed);
    if (score && better) project = { match: { project: p, part: first(parts) }, score, needed };
  }
  return job?.match ?? project?.match ?? null;
}

/**
 * Finds the part a running print most likely corresponds to: from the objects
 * on its plate when they're known, else by comparing the printer's job name
 * with part names and queued job names.
 */
export function matchPrint(projects: Project[], report: PrinterReport): PrintMatch | null {
  const byPlate = report.plate_objects?.length ? matchPlate(projects, report.plate_objects) : null;
  if (byPlate) return byPlate;
  const matches = printNameTest(report.subtask_name ?? "");
  let fallback: PrintMatch | null = null;
  const byRecent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const project of byRecent) {
    const hidden = new Set(project.hiddenGroups);
    for (const job of project.jobs) {
      if (job.status !== "queued" || job.printer) continue;
      const parts = job.items.map((it) => project.parts.find((p) => p.id === it.partId)).filter((p): p is Part => !!p);
      const hit = matches(job.name) ? parts[0] : parts.find((p) => matches(p.name));
      if (hit) return { project, part: hit, job };
    }
    if (!fallback) {
      const part = project.parts.find((p) => matches(p.name) && !hidden.has(p.group));
      if (part) fallback = { project, part };
    }
  }
  return fallback;
}

/**
 * Keeps a live connection to each configured printer, ties running prints to
 * project jobs and records the result when a print ends.
 */
/** The job a printer's print belongs to, and the part it's making, if known. */
export function currentPart(projects: Project[], printerId: string, report: PrinterReport) {
  const linked = linkedJob(projects, printerId, report);
  if (linked) {
    const matches = printNameTest(report.subtask_name ?? "");
    const parts = linked.job.items.flatMap((it) => linked.project.parts.find((p) => p.id === it.partId) ?? []);
    // The part the file is named after, else the first one in the job.
    const part = parts.find((p) => matches(p.name)) ?? parts[0];
    return { linked, match: part ? { project: linked.project, part } : null };
  }
  return { linked, match: ACTIVE_STATES.has(report.gcode_state ?? "") ? matchPrint(projects, report) : null };
}

/** X1 printers report this temperature in a different place from others. */
/** The slicer that likely made a print on an Elegoo printer: a resin slicer, unless it's G-code. */
function elegooSlicer(settings: Settings, file: string): SlicerId | null {
  const on = enabledSlicers(settings);
  if (/\.gcode$/i.test(file)) return mainSlicer(settings);
  return on.find((id) => id === "chitubox" || id === "lychee") ?? mainSlicer(settings);
}

export const chamberTemp = (r: PrinterReport) => r.chamber_temper || r.device?.ctc?.info?.temp;

/** How a printer's connection and state read as a status pill. */
export function statusPill(status?: PrinterStatus) {
  const state = status?.print.gcode_state ?? "";
  if (status?.error) return { label: "Offline", className: "pill-failed" };
  if (!status?.connected || !state) return { label: "Connecting…", className: "" };
  const className = ACTIVE_STATES.has(state) ? "pill-active" : state === "FAILED" ? "pill-failed" : state === "FINISH" ? "pill-done" : "";
  return { label: STATE_LABELS[state] ?? state, className };
}

export function usePrinters(store: Store, notify: (msg: string, kind?: "info" | "error") => void) {
  const [statuses, setStatuses] = useState<Record<string, PrinterStatus>>({});
  const printers = store.state?.settings.printers ?? [];
  const connected = useRef(new Map<string, string>());
  const prev = useRef<Record<string, { state?: string; run?: string }>>({});

  useEffect(() => {
    const unlisten = listen<PrinterStatus>("printer-status", (e) =>
      setStatuses((s) => ({ ...s, [e.payload.id]: e.payload })),
    );
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  // Open, restart or close connections to match the configured printers.
  const settingsKey = (p: PrinterConfig) => JSON.stringify([p.kind, p.ip, p.serial, p.accessCode, p.username]);
  const configKey = JSON.stringify(printers.map((p) => [p.id, settingsKey(p)]));
  useEffect(() => {
    // Klipper's API key is optional, and Elegoo printers have no login.
    const on = printers.filter((p) => !p.disabled && (p.accessCode || p.kind === "klipper" || p.kind === "elegoo"));
    const want = new Map(on.map((p) => [p.id, settingsKey(p)]));
    for (const id of [...connected.current.keys()]) {
      if (!want.has(id)) {
        api.printerDisconnect(id).catch(() => undefined);
        connected.current.delete(id);
        setStatuses(({ [id]: _, ...rest }) => rest);
      }
    }
    for (const p of printers) {
      const key = want.get(p.id);
      if (key && connected.current.get(p.id) !== key) {
        connected.current.set(p.id, key);
        const connect =
          p.kind === "prusa"
            ? api.prusaConnect({ id: p.id, host: p.ip, username: p.username ?? "", password: p.accessCode })
            : p.kind === "klipper"
              ? api.klipperConnect({ id: p.id, host: p.ip, apiKey: p.accessCode })
              : p.kind === "elegoo"
                ? api.elegooConnect({ id: p.id, host: p.ip, mainboard: p.serial })
                : api.printerConnect({ id: p.id, ip: p.ip, serial: p.serial, accessCode: p.accessCode });
        connect.catch((e) => notify(String(e), "error"));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  // Once per session, fill in filament from the files each Bambu printer keeps.
  const backfilled = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, st] of Object.entries(statuses)) {
      const printer = printers.find((p) => p.id === id);
      if (!st.connected || !printer || (printer.kind ?? "bambu") !== "bambu" || backfilled.current.has(id)) continue;
      backfilled.current.add(id);
      backfillFilament(store, printer)
        .then((n) => n && notify(`Filled in filament for ${n} part${n === 1 ? "" : "s"} from the print files on ${printer.name}.`))
        .catch((e) => console.warn(`Filament from ${printer.name}'s files:`, e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statuses]);

  useEffect(() => {
    const projects = store.state?.projects ?? [];
    for (const [id, st] of Object.entries(statuses)) {
      const r = st.print;
      if (!r.gcode_state) continue;
      // The weight and the plate can arrive after the print is picked up, once its file is read.
      const linked = r.filament_g || r.plate_objects ? linkedJob(projects, id, r) : null;
      if (linked?.job.status === "queued") {
        const { project, job } = linked;
        if (r.filament_g && job.printer!.filamentG !== r.filament_g) {
          store.actions.updateJob(project.id, job.id, (j) => {
            j.printer!.filamentG = r.filament_g;
          });
        }
        // The print's name may only give one of the parts on it; its file has them all.
        // Counted once, so parts taken out of the job by hand stay out.
        const plate = !job.printer!.counted && r.plate_objects ? countPlate(project, job, r.plate_objects) : null;
        if (plate) store.actions.countJob(project.id, job.id, plate);
      }
      // A print is looked at again once its plate is known, or can't be.
      const run = `${runKey(r)}${r.plate_objects?.length ? " plate" : r.plate_reading ? " reading" : ""}`;
      const before = prev.current[id];
      if (before && before.state === r.gcode_state && before.run === run) continue;
      prev.current[id] = { state: r.gcode_state, run };
      const printer = printers.find((p) => p.id === id);
      if (printer) onChange(store, notify, printer, projects, before?.state, r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statuses]);

  return statuses;
}

function onChange(
  store: Store,
  notify: (msg: string, kind?: "info" | "error") => void,
  printer: PrinterConfig,
  projects: Project[],
  prevState: string | undefined,
  r: PrinterReport,
) {
  const { actions } = store;
  const state = r.gcode_state ?? "";

  /** Sets a job to what the print's file says is on the plate, once it's been read. */
  const count = (project: Project, job: Job) => {
    const plate = r.plate_objects ? countPlate(project, job, r.plate_objects) : null;
    if (plate) actions.countJob(project.id, job.id, plate);
    return !!plate;
  };
  /**
   * Leaves a job with just what this print makes, so the rest stays queued.
   * Only done as the print is picked up: a job already on a printer is never
   * split again, whatever is in it by then.
   */
  const narrow = (project: Project, job: Job, named: JobItem[]) => {
    if (count(project, job)) return;
    if (named.length < job.items.length) actions.splitJob(project.id, job.id, named.map((it) => it.partId));
  };

  if (ACTIVE_STATES.has(state)) {
    // Already being tracked; its parts are left as they are.
    if (linkedJob(projects, printer.id, r)) return;
    // The plate says what's printing better than the name, so wait for it.
    if (r.plate_reading && !r.plate_objects?.length) return;
    const m = matchPrint(projects, r);
    if (!m) return;
    const started = Number(r.gcode_start_time) > 0 ? Number(r.gcode_start_time) * 1000 : Date.now();
    const slicer =
      printer.kind === "klipper" ? mainSlicer(store.state!.settings)
      : printer.kind === "elegoo" ? elegooSlicer(store.state!.settings, r.subtask_name ?? "")
      : (printer.kind ?? "bambu");
    // A print started outside 3Devil may be a rerun of an earlier one, as after
    // stopping a plate to adjust it: that run says what's on it, unless the
    // plate itself is known. OrcaSlicer reuses a name for different plates.
    const rerun =
      m.job || !r.subtask_name || r.plate_objects?.length
        ? undefined
        : m.project.jobs.find((j) => j.printer?.subtask === r.subtask_name);
    const job =
      m.job ??
      (rerun
        ? actions.createJob(m.project.id, rerun.items.map((it) => it.partId), slicer, rerun.name)
        : actions.createJob(m.project.id, [m.part.id], slicer, r.subtask_name?.split(" + ")[0]));
    if (!job) return;
    // Worked out before the job is tied to the print, after which it is all of it.
    const named = itemsInPrint(m.project, job, r.subtask_name ?? "");
    if (!m.job) {
      // Otherwise assume one copy until its plate is read.
      actions.updateJob(m.project.id, job.id, (j) => {
        j.items.forEach((it) => (it.qty = rerun?.items.find((x) => x.partId === it.partId)?.qty ?? 1));
      });
    }
    actions.updateJob(m.project.id, job.id, (j) => {
      j.printer = { printerId: printer.id, printerName: printer.name, subtask: r.subtask_name ?? "", startedAt: started, runId: r.job_id };
      if (!m.job) j.printer.fromPrinter = true;
    });
    if (m.job) narrow(m.project, m.job, named);
    else count(m.project, job);
    const others = new Set(r.plate_objects?.map(norm)).size - 1;
    notify(
      rerun
        ? `${printer.name} is printing ${job.name} (${m.project.name}) again — tracking the new run.`
        : `${printer.name} is printing “${m.part.name}”${others > 0 ? ` + ${others} more` : ""} (${m.project.name}) — tracking it as ${job.name}.`,
    );
    return;
  }

  if (state === "FINISH" || state === "FAILED") {
    const linked = linkedJob(projects, printer.id, r);
    if (!linked || linked.job.status !== "queued") return;
    const { project, job } = linked;
    const link = job.printer!;
    const sawEnd = !!prevState && ACTIVE_STATES.has(prevState);
    // On startup, only pick up a finished print if it's the same one we were tracking.
    const sameRun = link.runId ? link.runId === r.job_id : Number(r.gcode_start_time) * 1000 === link.startedAt;
    if (!sawEnd && !sameRun) return;
    if (link.awaitingReview) return;
    actions.updateJob(project.id, job.id, (j) => {
      j.printer!.endState = state;
      j.printer!.awaitingReview = true;
      if (sawEnd) j.printer!.durationSec = Math.max(0, Math.round((Date.now() - link.startedAt) / 1000));
    });
    notifyDesktop(
      state === "FINISH" ? `${printer.name} finished ${job.name}` : `${printer.name} stopped ${job.name}`,
      "Was the print successful? Open 3Devil to record it.",
    );
  }
}

let notifyAllowed: boolean | null = null;

/** Best-effort OS notification so a finished print is noticed while 3Devil is in the background. */
async function notifyDesktop(title: string, body: string) {
  try {
    const n = await import("@tauri-apps/plugin-notification");
    if (notifyAllowed === null) {
      notifyAllowed = (await n.isPermissionGranted()) || (await n.requestPermission()) === "granted";
    }
    if (notifyAllowed) n.sendNotification({ title, body });
  } catch {
    // Notifications are optional; the in-app prompt still appears.
  }
}
