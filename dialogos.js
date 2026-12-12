function dialog(message, options = {}) {
  const element = document.createElement("dialog");
  element.setAttribute("aria-label", "FeriaApp");
  element.style.cssText = "max-width:min(90vw,30rem);border:1px solid #819493;border-radius:14px;padding:1.25rem";
  const form = document.createElement("form");
  form.method = "dialog";
  const paragraph = document.createElement("p");
  paragraph.textContent = message;
  paragraph.style.whiteSpace = "pre-line";
  form.append(paragraph);
  const input = document.createElement("input");
  if (options.value !== undefined) {
    input.value = options.value;
    input.setAttribute("aria-label", message);
    form.append(input);
  }
  for (const [value, label] of [["ok", "Aceptar"], ["cancel", "Cancelar"]]) {
    if (value === "cancel" && !options.cancel) continue;
    const button = document.createElement("button");
    button.value = value;
    button.textContent = label;
    form.append(button);
  }
  element.append(form);
  document.body.append(element);
  return new Promise(resolve => {
    element.onclose = () => {
      const accepted = element.returnValue === "ok";
      element.remove();
      resolve(options.value === undefined ? accepted : accepted ? input.value : null);
    };
    element.showModal();
    if (options.value !== undefined) input.select();
  });
}
export function aviso(message) { void dialog(message); }
export const confirmar = message => dialog(message, {cancel: true});
export const solicitar = (message, value) => dialog(message, {cancel: true, value});
