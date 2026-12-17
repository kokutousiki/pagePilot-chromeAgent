// Character budgets are for serialized messages, not provider token limits.
export const MEMORY_MODES = {
  lite: { label: "精简", request: 48000, history: 150000, events: 180 },
  smart: { label: "智能", request: 110000, history: 480000, events: 360 },
  long: { label: "长记忆", request: 210000, history: 720000, events: 500 }
};

export function normalizeMemoryMode(mode) {
  return Object.hasOwn(MEMORY_MODES, mode) ? mode : "smart";
}

export function memoryProfile(mode) {
  return MEMORY_MODES[normalizeMemoryMode(mode)];
}

// Images can be megabytes of base64. Preserve the associated question and
// attachment captions when excluding image bytes from long-lived history.
export function messagesForStorage(messages) {
  return messages.map(message => {
    if (!Array.isArray(message.content)) return message;
    let imageNumber = 0;
    const content = message.content.map(part => part?.type === "image_url"
      ? { type: "text", text: "[图片附件 " + (++imageNumber) + " 已从本地历史中省略]" }
      : part);
    return { ...message, content };
  });
}
