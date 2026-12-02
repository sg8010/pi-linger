/**
 * Zero-height operational custom-message presentation adapter.
 *
 * Some extensions report background work through durable custom messages: the
 * Codex adapter, for example, appends a "Background shell completion" notice so
 * the model sees the finished command's output. Those notices are operational
 * status, not conversation, so Linger folds them with the rest of a run's tool
 * noise once that run settles.
 *
 * Rows stay visible while an agent run is active, exactly like tool rows, so
 * the user sees the notice arrive and can expand it. Ctrl+O still reveals every
 * hidden notice by expanding it. `/linger off` and export/share restore the
 * stock row. Presentation only: the message stays in the session and model
 * context.
 */
import * as PiCodingAgent from "@earendil-works/pi-coding-agent";
import { agentRunIsActive, lingerPresentationHides } from "./visibility.ts";

type CustomMessageLike = {
  customType?: unknown;
  details?: unknown;
};

type CustomMessagePresentation = {
  message?: CustomMessageLike;
  /** Pi keeps the global Ctrl+O state here; missing means "fail open". */
  _expanded?: boolean;
  /** Linger's latch: once folded, the row never reappears in a later run. */
  lingerOperationalRowHidden?: boolean;
};

type CustomMessageRenderFn = (
  this: CustomMessagePresentation,
  width: number,
) => string[];

type LingerCustomMessageLayoutPatch = {
  hidesOperationalCustomMessages: () => boolean;
};

const LINGER_CUSTOM_MESSAGE_LAYOUT_PATCH = Symbol.for(
  "pi-linger:custom-message-layout:pi-1.7.0",
);
const LINGER_CUSTOM_MESSAGE_LAYOUT_ORIGINAL_RENDER = Symbol.for(
  "pi-linger:custom-message-layout:original-render:pi-1.7.0",
);

/**
 * Operational custom-message types that are notices rather than conversation.
 *
 * `codex-shell-completion` is the Codex adapter's background shell completion
 * report. The renderer registered for it already collapses to a one-line label;
 * Linger removes that label after the run instead of leaving it in the
 * transcript forever.
 */
const OPERATIONAL_CUSTOM_TYPES = new Set(["codex-shell-completion"]);

/**
 * The Codex adapter also tags every model-facing developer message with this
 * namespaced details key. Custom callers can send their own `customType` through
 * that broker, so recognise the marker as well as the completion type.
 */
const CODEX_DEVELOPER_MESSAGE_MARKER =
  "@howaboua/pi-codex-conversion/developer-message";

function isOperationalCustomMessage(
  message: CustomMessageLike | undefined,
): boolean {
  if (!message) return false;
  if (
    typeof message.customType === "string" &&
    OPERATIONAL_CUSTOM_TYPES.has(message.customType)
  ) {
    return true;
  }
  const details = message.details;
  return Boolean(
    details &&
      typeof details === "object" &&
      CODEX_DEVELOPER_MESSAGE_MARKER in details,
  );
}

export function installLingerOperationalCustomMessageLayout(): void {
  const registry = globalThis as typeof globalThis & {
    [key: symbol]:
      | LingerCustomMessageLayoutPatch
      | CustomMessageRenderFn
      | undefined;
  };
  const hidesOperationalCustomMessages = (): boolean =>
    lingerPresentationHides("custom-message");

  const CustomMessageComponent = (
    PiCodingAgent as typeof PiCodingAgent & {
      CustomMessageComponent?: new (...args: never[]) => CustomMessagePresentation;
    }
  ).CustomMessageComponent;
  if (typeof CustomMessageComponent !== "function") {
    throw new Error("pi-linger requires Pi CustomMessageComponent");
  }

  const prototype = CustomMessageComponent.prototype as CustomMessagePresentation & {
    render?: CustomMessageRenderFn;
  };
  if (typeof prototype.render !== "function") {
    throw new Error("pi-linger requires Pi CustomMessageComponent.render");
  }

  // Capture Pi's real render exactly once. `/reload` re-imports this module, so
  // the "original" must never become a previous linger wrapper.
  if (
    typeof registry[LINGER_CUSTOM_MESSAGE_LAYOUT_ORIGINAL_RENDER] !== "function"
  ) {
    registry[LINGER_CUSTOM_MESSAGE_LAYOUT_ORIGINAL_RENDER] =
      prototype.render as CustomMessageRenderFn;
  }
  const originalRender = registry[
    LINGER_CUSTOM_MESSAGE_LAYOUT_ORIGINAL_RENDER
  ] as CustomMessageRenderFn;

  // Always rebind so after `/reload` the wrapper closes over this import's
  // visibility state instead of a stale one.
  prototype.render = function (
    this: CustomMessagePresentation,
    width: number,
  ): string[] {
    if (!hidesOperationalCustomMessages()) {
      return originalRender.call(this, width);
    }
    // Ctrl+O explicitly reveals the notice, even after it was folded.
    if (this._expanded === true) return originalRender.call(this, width);
    // Linger's latch: a folded row stays folded, so notices from earlier runs
    // do not reappear when a new run starts.
    if (this.lingerOperationalRowHidden) return [];
    if (agentRunIsActive()) return originalRender.call(this, width);
    if (this._expanded === false && isOperationalCustomMessage(this.message)) {
      this.lingerOperationalRowHidden = true;
      return [];
    }
    return originalRender.call(this, width);
  };

  registry[LINGER_CUSTOM_MESSAGE_LAYOUT_PATCH] = {
    hidesOperationalCustomMessages,
  };
}
