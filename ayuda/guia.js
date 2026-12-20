"use strict";

const $ = selector => document.querySelector(selector);
const contents = $("#topics");
const menu = $("#toggle");
const input = $("#query");
const viewer = $("#viewer");
const copy = $("#copy");
const articles = [...document.querySelectorAll("article")];
const normalize = text => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const icons = {
  inicio: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
  cuenta: "M16 8A4 4 0 1 1 8 8A4 4 0 1 1 16 8M4 21C4 12 20 12 20 21",
  instalar: "M8 2H16Q19 2 19 5V19Q19 22 16 22H8Q5 22 5 19V5Q5 2 8 2M11 18H13",
  productos: "M3 7 12 3 21 7V17L12 21 3 17ZM3 7 12 12 21 7M12 12V21M7 5 16 10",
  variantes: "M3 3H12L22 13 13 22 3 12ZM8 8H8.2",
  catalogo: "M9 8H21V21H9ZM15 5V3H3V16H6",
  fotos: "M3 4H21V20H3ZM3 17 9 11 13 15 16 12 21 17M15 8A1 1 0 1 0 17 8A1 1 0 1 0 15 8",
  "venta-rapida": "M14 2 4 14H11L10 22 20 10H13Z",
  carrito: "M2 4H6L8 15H19L21 7H7M8 20H9M18 20H19",
  stock: "M3 5H6V8H3ZM3 12H6V15H3ZM10 6H21M10 13H18M3 20H21",
  imprimibles: "M6 9V3H18V9M6 17H3V9H21V17H18M6 14H18V21H6ZM9 17H15",
  puestos: "M3 10H21L18 3H6ZM4 10V21H20V10M9 21V14H15V21M9 3L8 10M15 3L16 10",
  gastos: "M3 6H21V20H3ZM3 10H21M15 15H18M5 6 17 3",
  historial: "M4 3V20H21M8 16V12M13 16V7M18 16V4",
  conexion: "M3 3 21 21M9 5Q16 4 22 9M3 9 5 7M6 13Q8 11 10 11M15 11 18 13M9 17Q12 14 15 17M12 20V20.2",
  tienda: "M3 9H21L19 4H5ZM4 9V21H20V9M9 21V14H15V21",
  configuracion: "M3 6H8M12 6H21M3 12H14M18 12H21M3 18H5M9 18H21M8 4H12V8H8ZM14 10H18V14H14ZM5 16H9V20H5Z"
};

function linkFor(article) {
  const a = document.createElement("a");
  a.href = "#" + article.id;
  return a;
}

// The article markup is the single source for the index, search and paging.
const index = articles.map((article, i) => {
  const {group, title, terms} = article.dataset;
  if (group !== articles[i - 1]?.dataset.group) {
    const label = document.createElement("strong");
    label.textContent = group;
    contents.append(label);
  }
  const link = linkFor(article);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", icons[article.id] || icons.inicio);
  svg.append(path);
  link.append(svg, title);
  contents.append(link);
  return {
    article, link,
    title: normalize(title + " " + article.querySelector("h2").textContent),
    keywords: normalize(terms),
    body: normalize(article.textContent)
  };
});

let current, copyTimer;
function toggleMenu(open) {
  menu.setAttribute("aria-expanded", String(open));
}

function render(id, jump) {
  const i = Math.max(0, articles.findIndex(a => a.id === id));
  current = articles[i];
  input.value = "";
  search();
  toggleMenu(false);
  for (const {article, link} of index) {
    article.hidden = article !== current;
    if (article.hidden) link.removeAttribute("aria-current");
    else link.setAttribute("aria-current", "page");
  }
  const heading = current.querySelector("h2");
  document.title = heading.textContent + " · Ayuda de FeriaApp";
  $("#count").textContent = "Guía " + (i + 1) + " de " + index.length;
  $("#url").hidden = true;
  $("#copy span").textContent = "Copiar enlace";
  const pager = $("#pager");
  pager.replaceChildren();
  for (const direction of [-1, 1]) {
    const destination = articles[i + direction];
    if (!destination) continue;
    const a = linkFor(destination);
    const label = document.createElement("small");
    label.textContent = direction === 1 ? "Siguiente →" : "← Anterior";
    a.append(label, destination.dataset.title);
    a.rel = direction === 1 ? "next" : "prev";
    pager.append(a);
  }
  if (jump) {
    heading.focus({preventScroll:true});
    $("#lectura").scrollIntoView({block:"start"});
  }
}

function search() {
  const text = normalize(input.value.trim());
  $("#clear").hidden = !text;
  $(".layout").hidden = !!text;
  $("#resultados").hidden = !text;
  if (!text) return;
  const words = text.split(/[^a-z0-9]+/).filter(word =>
    word && !/^(como|para|hago|puedo|se|un|una|de|en|el|la|los|las|mi|mis|y|que|del|al)$/.test(word)
  ).map(word => word.length > 4 ? word.replace(/s$/, "") : word);
  const matches = index.map(guide => {
    const score = word => guide.title.includes(word) ? 6 :
      guide.keywords.includes(word) ? 3 : guide.body.includes(word) ? 1 : 0;
    const exact = guide.title.includes(text) || guide.keywords.includes(text) ? 8 : 0;
    return {guide, score: words.every(score) ? words.reduce((n,w) => n + score(w),exact) : 0};
  }).filter(result => result.score).sort((a,b) => b.score - a.score);
  $("#resultados h2").textContent = matches.length === 0 ? "No encontramos esa guía" :
    matches.length === 1 ? "1 guía encontrada" : matches.length + " guías encontradas";
  const list = $("#matches");
  list.replaceChildren();
  if (!matches.length) list.textContent = "Probá con una palabra como «venta», «stock» o «fotos».";
  for (const {guide:{article}} of matches) {
    const a = linkFor(article);
    const title = document.createElement("strong");
    title.textContent = article.querySelector("h2").textContent;
    a.append(title, article.querySelector(".lead").cloneNode(true));
    list.append(a);
  }
}

input.oninput = search;
$("form").onsubmit = event => {
  event.preventDefault();
  $("#matches a")?.click();
};
$("#clear").onclick = $("#reset").onclick = () => {
  input.value = "";
  search();
  input.focus();
};
menu.onclick = () => toggleMenu(menu.getAttribute("aria-expanded") !== "true");
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || viewer.open) return;
  if (input.value) $("#clear").click();
  else if (menu.getAttribute("aria-expanded") === "true") {
    toggleMenu(false);
    menu.focus();
  }
});

document.addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const figure = event.target.closest("figure");
  if (figure && !figure.classList.contains("missing") && viewer.showModal) {
    event.preventDefault();
    const image = figure.querySelector("img");
    $("#viewer img").src = image.src;
    $("#viewer img").alt = image.alt;
    $("#caption").textContent = figure.querySelector("figcaption").textContent;
    viewer.classList.remove("zoom");
    viewer.showModal();
    viewer.scrollTo(0, 0);
    return;
  }
  const hash = event.target.closest('a[href^="#"]')?.hash;
  if (hash && articles.some(a => "#" + a.id === hash)) {
    event.preventDefault();
    if (location.hash !== hash) history.pushState(null, "", hash);
    render(hash.slice(1), true);
  } else if (!event.target.closest("aside")) toggleMenu(false);
});
window.addEventListener("popstate", () => render(location.hash.slice(1), true));
$("#viewer button").onclick = () => viewer.close();
viewer.onclick = event => {
  if (event.target === viewer) viewer.close();
  if (event.target === $("#viewer img")) {
    const image = event.target;
    const x = event.offsetX / image.clientWidth, y = event.offsetY / image.clientHeight;
    viewer.classList.toggle("zoom");
    viewer.scrollTo(x * image.clientWidth - viewer.clientWidth / 2,
      y * image.clientHeight - viewer.clientHeight / 2);
  }
};

copy.onclick = async () => {
  const url = new URL("./ayuda.html#" + current.id, location.href).href;
  const label = $("#copy span");
  clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(url);
    label.textContent = "Enlace copiado";
    copyTimer = setTimeout(() => label.textContent = "Copiar enlace", 2400);
  } catch {
    const field = $("#url");
    field.value = url;
    field.hidden = false;
    field.select();
    label.textContent = "Copiá el enlace";
  }
};

// Unread screenshots may be unavailable on a device without a signal.
for (const img of document.querySelectorAll("figure img")) {
  const figure = img.closest("figure");
  img.onerror = () => figure.classList.add("missing");
  img.onload = () => figure.classList.remove("missing");
  if (img.complete && !img.naturalWidth) img.onerror();
}
window.addEventListener("online", () => {
  for (const img of document.querySelectorAll("figure.missing img")) img.src = img.src;
});

for (const el of document.querySelectorAll("aside, .tools, #pager, form")) el.hidden = false;
render(location.hash.slice(1), false);
