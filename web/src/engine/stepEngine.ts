// The step engine walks a learner through a skill pack's practice steps on
// Hisaab. It never speaks. It watches the practice app (its state and the
// click or change that produced it) and emits events that the session
// controller turns into speech and pointing:
//   step-started     say the step            step-done        praise, then the next step
//   mistake          say the correction      pointer-changed  move the arrow
//   all-done         outro, then the quiz
// A step is ticked only when Hisaab's state proves it (doneWhen), never
// because the learner says so.
//
// Where the pointer goes:
//   - normally on the current step's element (tone "guide");
//   - after a pack mistake with a recoverTarget, on that element (tone
//     "mistake") until the learner recovers: they click it, it leaves the
//     screen, the step's own element comes back on screen, or (a state
//     mistake) they put it right, e.g. Rate back to 1,250;
//   - when the step's element is not on screen at all (the learner wandered
//     off), on the way back to it: the dashboard tile for its screen, or Home.
// When the learner comes back to the step's screen, earlier steps are checked
// again: Cancel or Home throws an unsaved form away, so the lesson goes back
// to the first step that no longer holds (never once the bill is saved).
// A learner who goes straight to a later step (clicks its own button and its
// check holds, e.g. Save before opening Tax Details) moves on from there; the
// steps passed over stay unticked. Only a step that just shows something
// (Tax Details) is passed over this way, never one that fills in the bill.
// A step whose screen can't be opened again (the invoice preview shows only
// after a save) is passed over when the learner leaves that screen.
// Decisions that depend on what is on screen run a moment after each change
// (VISIBILITY_CHECK_DELAYS_MS), so a practice app that lists its visible
// targets from the DOM has re-rendered by then and the arrow never flickers.

import type { HisaabState } from "../../../shared/hisaab";
import { pickLocalized } from "../../../shared/languages";
import { allConditionsHold } from "../../../shared/pack";
import type { PracticeMistake, PracticeStep, StateCondition } from "../../../shared/pack";
import type { PracticeEvent, StepEngine, StepEngineEvent, StepEngineOptions, StepStats, StepStatus } from "../contracts";
import { isNavigationOrAction, isViewOnly, targetLabel, wayBackCandidates, wrongClickLine } from "./practiceTargets";

/** The same correction is not said again within this time. */
export const SAME_MISTAKE_INTERVAL_MS = 4000;
/** At most one generic wrong-click correction in this time. */
export const GENERIC_MISTAKE_INTERVAL_MS = 3000;
/** When to look at what is on screen after a change (ms after it). */
export const VISIBILITY_CHECK_DELAYS_MS: readonly number[] = [60, 400];

type PointerTone = "guide" | "mistake";
/** Why the pointer is where it is. */
type PointerReason = "none" | "step" | "recover" | "way-back";
type PointerState = { targetId: string | null; tone: PointerTone; reason: PointerReason };

type Recovery = {
  /** The pack mistake that moved the arrow (a state mistake's recovery ends once it is put right). */
  mistake: PracticeMistake;
  /** The recover target was seen on screen, so its disappearance means the learner left that screen. */
  sawRecoverTargetVisible: boolean;
  /** The step's element was seen off screen, so its return means the learner is back on track. */
  sawStepTargetHidden: boolean;
  visibilityChecks: number;
};

type FoundMistake = {
  /** null: a generic wrong click. */
  mistake: PracticeMistake | null;
  /** The same key is not said twice within SAME_MISTAKE_INTERVAL_MS. */
  key: string;
};

type StateMistake = PracticeMistake & { whenState: StateCondition[] };

function hasWhenState(mistake: PracticeMistake): mistake is StateMistake {
  return Array.isArray(mistake.whenState) && mistake.whenState.length > 0;
}

export function createStepEngine(options: StepEngineOptions): StepEngine {
  const { pack, practice, getLanguage } = options;
  // The session never starts an engine for a board-only pack (no practice); if one is made anyway it has no steps.
  const steps = pack.practice?.steps ?? [];
  const listeners = new Set<(event: StepEngineEvent) => void>();

  // One run is start() … stop(); queued work and timers from an older run do nothing.
  let run = 0;
  let running = false;
  let unsubscribePractice: (() => void) | null = null;

  let currentIndex = -1;
  let doneWithoutHelp: boolean[] = [];
  /** Steps that needed a hint or a correction (kept if the lesson goes back to them). */
  const helpedSteps = new Set<number>();
  /** Steps passed over when the learner went straight to the goal: never ticked. */
  const skippedSteps = new Set<number>();
  let hintsUsed = 0;
  let mistakesCaught = 0;
  let startedAt = Date.now();
  let finishedAt: number | null = null;

  let pointer: PointerState = { targetId: null, tone: "guide", reason: "none" };
  let recovery: Recovery | null = null;
  /** The current step's element was seen off screen since the step started. */
  let stepTargetLeftScreen = false;
  /** The current step's conditions that already held when it started (Rate 1,250 on the Qty step). */
  let heldAtStepStart: StateCondition[] = [];
  /** For each whenState mistake of the current step: did it match at the last change? */
  let whenStateMatched = new Map<string, boolean>();
  const lastSaidAt = new Map<string, number>();
  let lastGenericAt = Number.NEGATIVE_INFINITY;
  let visibilityTimers: ReturnType<typeof setTimeout>[] = [];

  // A listener may change the practice app while we emit (the app then
  // notifies us again); that work waits until the current work is finished.
  let busy = false;
  const pendingWork: (() => void)[] = [];

  function exclusive(work: () => void): void {
    pendingWork.push(work);
    if (busy) return;
    busy = true;
    try {
      for (let next = pendingWork.shift(); next; next = pendingWork.shift()) {
        try {
          next();
        } catch (error) {
          console.error("[stepEngine] failed to handle a practice change", error);
        }
      }
    } finally {
      busy = false;
    }
  }

  function isLive(runId: number): boolean {
    return running && runId === run;
  }

  function currentStepOrNull(): PracticeStep | null {
    return currentIndex >= 0 && currentIndex < steps.length ? steps[currentIndex] : null;
  }

  function emit(event: StepEngineEvent): void {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error("[stepEngine] a listener failed", error);
      }
    }
  }

  function setPointer(targetId: string | null, tone: PointerTone, reason: PointerReason, always = false): void {
    const changed = targetId !== pointer.targetId || tone !== pointer.tone;
    pointer = { targetId, tone, reason };
    if (changed || always) emit({ kind: "pointer-changed", targetId, tone });
  }

  // ── Steps ────────────────────────────────────────────────────────────────

  /** Makes `index` the current step; completes it, and the ones after it, at once while the state already satisfies them. */
  function enterStep(index: number, runId: number): void {
    for (let next = index; isLive(runId); next += 1) {
      if (next >= steps.length) {
        finish();
        return;
      }
      const step = steps[next];
      currentIndex = next;
      recovery = null;
      stepTargetLeftScreen = false;
      const state = practice.getState();
      heldAtStepStart = step.doneWhen.filter((condition) => allConditionsHold(state, [condition]));
      // Edge-triggered: a whenState mistake that already matches when the step starts is not the learner's doing.
      whenStateMatched = new Map(
        (step.mistakes ?? []).filter(hasWhenState).map((mistake) => [mistake.id, allConditionsHold(state, mistake.whenState)]),
      );
      emit({ kind: "step-started", step, index: next });
      if (!isLive(runId)) return;
      if (!allConditionsHold(state, step.doneWhen)) {
        setPointer(step.target, "guide", "step", true);
        scheduleVisibilityChecks(runId);
        return;
      }
      completeCurrentStep();
    }
  }

  function completeCurrentStep(): void {
    const index = currentIndex;
    const withoutHelp = !helpedSteps.has(index);
    doneWithoutHelp[index] = withoutHelp;
    skippedSteps.delete(index);
    currentIndex = index + 1;
    recovery = null;
    emit({ kind: "step-done", step: steps[index], index, withoutHelp });
  }

  function finish(): void {
    currentIndex = steps.length;
    finishedAt = Date.now();
    recovery = null;
    clearVisibilityTimers();
    setPointer(null, "guide", "none");
    emit({ kind: "all-done" });
  }

  // ── Practice changes ─────────────────────────────────────────────────────

  function handlePracticeChange(state: HisaabState, event: PracticeEvent | null, runId: number): void {
    const step = currentStepOrNull();
    if (!isLive(runId) || !step) return;
    const clickedId = event?.kind === "click" ? event.targetId : null;

    // Following the arrow is never a mistake, and clicking the recover target
    // (or the step's own element) ends a recovery, unless its state mistake
    // still holds (Tax Details clicked while Place of Supply is still wrong).
    const followedArrow = clickedId !== null && (clickedId === pointer.targetId || clickedId === step.target);
    if (followedArrow && pointer.reason === "recover" && !(recovery && stillWrong(recovery.mistake, state))) {
      endRecovery(step);
      if (!isLive(runId)) return;
    }

    const done = allConditionsHold(state, step.doneWhen);
    // Tracked on every change, so an old edge never fires later.
    const newlyMatched = updateWhenStateMatches(step, state);

    // A state mistake that was put right (Rate back to 1,250) ends its recovery: the arrow goes back to the step.
    if (!done && recovery && pointer.reason === "recover" && mistakePutRight(recovery.mistake, state)) {
      endRecovery(step);
      if (!isLive(runId)) return;
    }

    const laterIndex = done ? -1 : laterStepReached(state, clickedId);
    if (laterIndex >= 0) {
      for (let index = currentIndex; index < laterIndex; index += 1) {
        if (!allConditionsHold(state, steps[index].doneWhen)) {
          skippedSteps.add(index);
          continue;
        }
        skippedSteps.delete(index);
        doneWithoutHelp[index] = !helpedSteps.has(index);
      }
      currentIndex = laterIndex;
      completeCurrentStep();
      enterStep(currentIndex, runId);
      return;
    }

    // A change that finishes the step is never a mistake, whatever was clicked.
    if (!done) {
      const visible = visibleTargetIds();
      // Leaving a screen that can't be opened again (Home on the invoice preview) is not a mistake: the lesson moves on.
      if (visible && cannotGoBackTo(step, visible)) {
        passOverCurrentStep(runId);
        return;
      }
      const found = findMistake(step, clickedId, followedArrow, newlyMatched);
      if (found) {
        reportMistake(step, found, event, runId);
        if (!isLive(runId)) return;
      }
      if (visible) observeScreen(step, visible);
      scheduleVisibilityChecks(runId);
      return;
    }
    completeCurrentStep();
    enterStep(currentIndex, runId);
  }

  /**
   * The learner clicked a later step's own button and its check holds (Save
   * before opening Tax Details): that step's index, so the lesson goes on
   * from there; else -1. Every step passed over on the way must hold already
   * or just show something (Tax Details), so a bill with a field still wrong
   * (Save with the wrong Qty) is never taken as done. Form fields never jump.
   */
  function laterStepReached(state: HisaabState, clickedId: string | null): number {
    if (clickedId === null || !isNavigationOrAction(clickedId)) return -1;
    for (let index = steps.length - 1; index > currentIndex; index -= 1) {
      const later = steps[index];
      if (later.target !== clickedId || !allConditionsHold(state, later.doneWhen)) continue;
      const passedOver = steps.slice(currentIndex, index);
      if (passedOver.every((passed) => isViewOnly(passed.target) || allConditionsHold(state, passed.doneWhen))) return index;
    }
    return -1;
  }

  /** The step's element is off screen and nothing leads back to its screen (the invoice preview opens only on a save). */
  function cannotGoBackTo(step: PracticeStep, visible: Set<string>): boolean {
    return !visible.has(step.target) && wayBackCandidates(step.target).length === 0;
  }

  /** Moves on without ticking the current step (Print, after the learner left the bill preview). */
  function passOverCurrentStep(runId: number): void {
    skippedSteps.add(currentIndex);
    enterStep(currentIndex + 1, runId);
  }

  /** A state mistake whose condition still holds. */
  function stillWrong(mistake: PracticeMistake, state: HisaabState): boolean {
    return hasWhenState(mistake) && allConditionsHold(state, mistake.whenState);
  }

  /** A state mistake was put right: its condition no longer holds, and the step's conditions that held when it started hold again. */
  function mistakePutRight(mistake: PracticeMistake, state: HisaabState): boolean {
    if (!hasWhenState(mistake) || stillWrong(mistake, state)) return false;
    return heldAtStepStart.length > 0 && allConditionsHold(state, heldAtStepStart);
  }

  function updateWhenStateMatches(step: PracticeStep, state: HisaabState): StateMistake[] {
    const newlyMatched: StateMistake[] = [];
    for (const mistake of step.mistakes ?? []) {
      if (!hasWhenState(mistake)) continue;
      const matches = allConditionsHold(state, mistake.whenState);
      if (matches && whenStateMatched.get(mistake.id) !== true) newlyMatched.push(mistake);
      whenStateMatched.set(mistake.id, matches);
    }
    return newlyMatched;
  }

  /** At most one correction per change: the pack's click mistake, then its state mistake, then a generic wrong click. */
  function findMistake(step: PracticeStep, clickedId: string | null, followedArrow: boolean, newlyMatched: StateMistake[]): FoundMistake | null {
    if (clickedId !== null && !followedArrow) {
      const clicked = step.mistakes?.find((mistake) => mistake.whenClicked?.includes(clickedId));
      if (clicked) return { mistake: clicked, key: `${step.id}:${clicked.id}` };
    }
    const changed = newlyMatched[0];
    if (changed) return { mistake: changed, key: `${step.id}:${changed.id}` };
    // While the learner finds their way back from a mistake, their clicks are attempts to recover, not new mistakes.
    if (clickedId !== null && !followedArrow && pointer.reason !== "recover" && isWrongClick(step, clickedId)) {
      return { mistake: null, key: `${step.id}:wrong-click:${clickedId}` };
    }
    return null;
  }

  function isWrongClick(step: PracticeStep, targetId: string): boolean {
    if (targetId === step.target || step.allowedTargets?.includes(targetId)) return false;
    return isNavigationOrAction(targetId);
  }

  function reportMistake(step: PracticeStep, found: FoundMistake, event: PracticeEvent | null, runId: number): void {
    helpedSteps.add(currentIndex);
    const now = Date.now();
    const generic = found.mistake === null;
    const lastSaid = lastSaidAt.get(found.key);
    const repeatedTooSoon = lastSaid !== undefined && now - lastSaid < SAME_MISTAKE_INTERVAL_MS;
    const genericTooSoon = generic && now - lastGenericAt < GENERIC_MISTAKE_INTERVAL_MS;
    if (!repeatedTooSoon && !genericTooSoon) {
      lastSaidAt.set(found.key, now);
      if (generic) lastGenericAt = now;
      mistakesCaught += 1;
      const clickedId = event?.kind === "click" ? event.targetId : null;
      const clickedLabel = event?.kind === "click" ? event.label || targetLabel(event.targetId) : null;
      const language = getLanguage();
      const say = found.mistake
        ? pickLocalized(found.mistake.say, language)
        : wrongClickLine(language, targetLabel(clickedId ?? "", clickedLabel), targetLabel(step.target));
      emit({ kind: "mistake", step, mistake: found.mistake, clickedId, clickedLabel, say });
      if (!isLive(runId)) return;
    }
    // The arrow moves even when the words are held back, so it always shows the way out.
    const mistake = found.mistake;
    if (mistake?.recoverTarget) {
      recovery = { mistake, sawRecoverTargetVisible: false, sawStepTargetHidden: false, visibilityChecks: 0 };
      setPointer(mistake.recoverTarget, "mistake", "recover");
    }
  }

  function endRecovery(step: PracticeStep): void {
    recovery = null;
    setPointer(step.target, "guide", "step");
  }

  // ── What is on screen ────────────────────────────────────────────────────

  function scheduleVisibilityChecks(runId: number): void {
    clearVisibilityTimers();
    visibilityTimers = VISIBILITY_CHECK_DELAYS_MS.map((delay) => setTimeout(() => exclusive(() => checkVisibility(runId)), delay));
  }

  function clearVisibilityTimers(): void {
    for (const timer of visibilityTimers) clearTimeout(timer);
    visibilityTimers = [];
  }

  function visibleTargetIds(): Set<string> | null {
    try {
      return new Set(practice.visibleTargets().map((target) => target.id));
    } catch (error) {
      console.error("[stepEngine] visibleTargets failed", error);
      return null;
    }
  }

  /** Remembers what was on screen. The arrow is moved only in checkVisibility, once the app has re-rendered. */
  function observeScreen(step: PracticeStep, visible: Set<string>): void {
    const stepTargetVisible = visible.has(step.target);
    if (!stepTargetVisible) stepTargetLeftScreen = true;
    if (recovery && pointer.reason === "recover" && pointer.targetId !== null) {
      if (visible.has(pointer.targetId)) recovery.sawRecoverTargetVisible = true;
      if (!stepTargetVisible) recovery.sawStepTargetHidden = true;
    }
  }

  function checkVisibility(runId: number): void {
    const step = currentStepOrNull();
    if (!isLive(runId) || !step) return;
    const visible = visibleTargetIds();
    if (!visible) return;
    observeScreen(step, visible);
    const stepTargetVisible = visible.has(step.target);

    // Off a screen that can't be opened again: move on instead of pointing at nothing.
    if (cannotGoBackTo(step, visible)) {
      passOverCurrentStep(runId);
      return;
    }

    // Back on the step's screen after leaving it: go back to the first earlier step that no longer holds.
    // A saved bill was not thrown away, so there is nothing to redo.
    if (stepTargetVisible && stepTargetLeftScreen) {
      stepTargetLeftScreen = false;
      const state = practice.getState();
      const undone = state.invoice.saved ? -1 : steps.findIndex((earlier, index) => index < currentIndex && !allConditionsHold(state, earlier.doneWhen));
      if (undone >= 0) {
        enterStep(undone, runId);
        return;
      }
    }

    let recovered = false;
    if (recovery && pointer.reason === "recover" && pointer.targetId !== null) {
      recovery.visibilityChecks += 1;
      const leftThatScreen = recovery.sawRecoverTargetVisible && !visible.has(pointer.targetId);
      const backOnTrack = recovery.sawStepTargetHidden && stepTargetVisible;
      // A recover target that never shows up can't be followed, so the arrow doesn't wait on it.
      const neverShown = !recovery.sawRecoverTargetVisible && recovery.visibilityChecks >= VISIBILITY_CHECK_DELAYS_MS.length;
      if (!leftThatScreen && !backOnTrack && !neverShown) return;
      recovery = null;
      recovered = true;
    }

    // One pointer move per check: the step's element if it is on screen, else the way back to it.
    if (stepTargetVisible) {
      setPointer(step.target, "guide", "step");
      return;
    }
    const wayBack = wayBackCandidates(step.target).find((id) => visible.has(id)) ?? null;
    if (wayBack !== null) {
      setPointer(wayBack, "guide", "way-back");
    } else if (recovered || pointer.reason === "way-back") {
      // Nothing on screen leads back: stay on the step's element (the overlay fades until it shows).
      setPointer(step.target, "guide", "step");
    }
  }

  function teardown(): void {
    unsubscribePractice?.();
    unsubscribePractice = null;
    clearVisibilityTimers();
  }

  return {
    start(): void {
      exclusive(() => {
        teardown();
        run += 1;
        const runId = run;
        running = true;
        currentIndex = -1;
        doneWithoutHelp = steps.map(() => false);
        helpedSteps.clear();
        skippedSteps.clear();
        stepTargetLeftScreen = false;
        heldAtStepStart = [];
        hintsUsed = 0;
        mistakesCaught = 0;
        startedAt = Date.now();
        finishedAt = null;
        pointer = { targetId: null, tone: "guide", reason: "none" };
        recovery = null;
        whenStateMatched = new Map();
        lastSaidAt.clear();
        lastGenericAt = Number.NEGATIVE_INFINITY;
        unsubscribePractice = practice.subscribe((state, event) => exclusive(() => handlePracticeChange(state, event, runId)));
        enterStep(0, runId);
      });
    },

    stop(): void {
      if (!running) return;
      teardown();
      running = false;
      run += 1;
      recovery = null;
      const hadPointer = pointer.targetId !== null;
      pointer = { targetId: null, tone: "guide", reason: "none" };
      // Tell the overlay to let go of the element.
      if (hadPointer) emit({ kind: "pointer-changed", targetId: null, tone: "guide" });
    },

    get currentIndex(): number {
      return currentIndex;
    },

    currentStep(): PracticeStep | null {
      return currentStepOrNull();
    },

    statuses(): StepStatus[] {
      return steps.map((_, index) => {
        if (index === currentIndex) return "current";
        return index < currentIndex && !skippedSteps.has(index) ? "done" : "todo";
      });
    },

    pointerTarget(): { targetId: string | null; tone: PointerTone } {
      return { targetId: pointer.targetId, tone: pointer.tone };
    },

    hint(): string {
      const step = currentStepOrNull();
      // Nothing to help with before the first step or after the last.
      if (!step) return "";
      hintsUsed += 1;
      helpedSteps.add(currentIndex);
      return pickLocalized(step.hint ?? step.say, getLanguage());
    },

    subscribe(listener: (event: StepEngineEvent) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    stats(): StepStats {
      const passed = Math.max(0, Math.min(currentIndex, steps.length));
      const doneIndexes = steps.map((_, index) => index).filter((index) => index < passed && !skippedSteps.has(index));
      return {
        stepsTotal: steps.length,
        stepsDone: doneIndexes.length,
        stepsWithoutHelp: doneIndexes.filter((index) => doneWithoutHelp[index]).length,
        mistakesCaught,
        hintsUsed,
        startedAt,
        finishedAt,
      };
    },
  };
}
