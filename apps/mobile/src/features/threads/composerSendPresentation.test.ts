import { describe, expect, it } from "vite-plus/test";

import { resolveComposerSendPresentation } from "./composerSendPresentation";

const idle = {
  editingQueuedMessage: false,
  running: false,
  canSteer: false,
  followUpBehavior: "queue",
  deliveryDeferred: false,
} as const;

describe("resolveComposerSendPresentation", () => {
  it.each([false, true])("uses the send arrow when deferred is %s", (deliveryDeferred) => {
    expect(resolveComposerSendPresentation({ ...idle, deliveryDeferred })).toMatchObject({
      icon: "arrow.up",
      label: deliveryDeferred ? "Queue" : "Send",
      action: null,
    });
    expect(
      resolveComposerSendPresentation({ ...idle, editingQueuedMessage: true, deliveryDeferred })
        .icon,
    ).toBe("checkmark");
  });

  it("never promises steering the provider cannot do", () => {
    const presentation = resolveComposerSendPresentation({
      ...idle,
      running: true,
      canSteer: false,
      followUpBehavior: "steer",
    });

    expect(presentation.label).toBe("Queue");
    expect(presentation.action).toBe("queue");
    expect(presentation.icon).toBe("list.number");
    expect(presentation.alternate).toBeNull();
    expect(presentation.offersFollowUpChoice).toBe(false);
  });
});
