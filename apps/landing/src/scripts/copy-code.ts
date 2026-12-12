const copyLabel = "Copy";
const copiedLabel = "Copied";
const failedLabel = "Copy failed";

function fallbackCopy(text: string) {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  try {
    document.execCommand("copy");
    return true;
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

for (const pre of document.querySelectorAll("article pre")) {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block";
  pre.replaceWith(wrapper);
  wrapper.append(pre);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy-button";
  button.textContent = copyLabel;
  button.setAttribute("aria-label", "Copy code");

  button.addEventListener("click", async () => {
    const text = pre.textContent ?? "";
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = fallbackCopy(text);
    }
    button.textContent = copied ? copiedLabel : failedLabel;
    window.setTimeout(() => {
      button.textContent = copyLabel;
    }, 1600);
  });

  const head = document.createElement("div");
  head.className = "code-head";
  head.append(button);
  wrapper.prepend(head);
}
