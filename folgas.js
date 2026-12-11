// Página "Folgas": calendário mensal.
// admin: marca e vê as folgas de todos | gerente: vê as da sua loja | demais: só as próprias.
//
// Firestore: folgas/{uid}_{AAAA-MM}
//   { uid, nomeUsuario, cargo, loja, mes: "AAAA-MM", dias: [3, 10, 17], atualizadoEm }
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { arrayRemove, arrayUnion, collection, doc, getDocs, getFirestore, onSnapshot, query, serverTimestamp, setDoc, where } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { loadVerifiedAccessProfile } from "./access-profile.js";

// painel.js já inicializa o app, o App Check e o cache do Firestore
const app = getApp();
const db = getFirestore(app);
const verifiedAccess = await loadVerifiedAccessProfile(getAuth(app), db);
const me = verifiedAccess?.profile;

const role = (me?.cargo || "").toLowerCase();
const isAdmin = ["admin", "administrador"].includes(role);
const isManager = role === "gerente";
const seesTeam = isAdmin || isManager;

// Perfis que não são funcionários e não entram na lista de folgas
const NOT_EMPLOYEES = ["admin", "administrador", "login"];
const ROLE_LABELS = {
  gerente: "Gerente",
  vendedor: "Vendedor",
  vendedor_caixa: "Vendedor/Caixa",
  caixa: "Caixa",
  estoquista: "Estoquista",
  estoquista_caixa: "Estoquista/Caixa",
  estoque: "Estoquista",
  almoxarifado: "Almoxarifado",
  funcionario: "Funcionário"
};

const $ = (id) => document.getElementById(id);
const grid = $("folgasGrid");
const storeSelect = $("folgasStore");
const employeeSelect = $("folgasEmployee");

let shownMonth = firstDayOfMonth(new Date());
let employees = [];   // só o admin carrega
let records = [];     // documentos de folgas do mês exibido
let selectedDay = null;
let loading = false;
let errorMessage = "";
let unsubscribe = null;

function firstDayOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function monthKey() {
  return `${shownMonth.getFullYear()}-${String(shownMonth.getMonth() + 1).padStart(2, "0")}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function storeLabel(loja) {
  if (!loja) return "Administrativo";
  return /^\d+$/.test(loja) ? `Loja ${loja}` : loja;
}

function roleLabel(cargo) {
  return ROLE_LABELS[(cargo || "").toLowerCase()] || cargo;
}

const byName = (a, b) => a.nomeUsuario.localeCompare(b.nomeUsuario, "pt-BR");

function inStoreFilter(person) {
  return !isAdmin || !storeSelect.value || person.loja === storeSelect.value;
}

// Cada loja tem uma cor fixa na visão do admin (as classes estão no painel.css)
const STORE_COLORS = 8;
const storeNumber = (a, b) => a.localeCompare(b, "pt-BR", { numeric: true });

function allStores() {
  return [...new Set(employees.map((e) => e.loja).filter(Boolean))].sort(storeNumber);
}

function storeClass(loja) {
  const index = isAdmin ? allStores().indexOf(loja) : -1;
  return index < 0 ? "" : `folgas-store folgas-store-${index % STORE_COLORS}`;
}

const isManagerRecord = (person) => (person.cargo || "").toLowerCase() === "gerente";

// Agrupa por loja, com o gerente na frente
function byStoreAndRole(a, b) {
  return storeNumber(a.loja || "", b.loja || "")
    || isManagerRecord(b) - isManagerRecord(a)
    || byName(a, b);
}

// No card cabe só o primeiro nome; nomes repetidos ganham a inicial do sobrenome
function shortName(person, people) {
  const [first, ...rest] = person.nomeUsuario.split(/\s+/);
  const repeated = people.some((p) => p.uid !== person.uid && p.nomeUsuario.split(/\s+/)[0] === first);
  return repeated && rest.length ? `${first} ${rest.at(-1)[0]}.` : first;
}

function renderLegend() {
  const box = $("folgasLegend");
  const stores = allStores().filter((loja) => inStoreFilter({ loja }));
  box.hidden = !isAdmin || !stores.length;
  box.replaceChildren(
    ...stores.map((loja) => element("span", `folgas-chip ${storeClass(loja)}`, storeLabel(loja))),
    element("span", "folgas-legend-note", "Gerente em negrito")
  );
}

function selectedEmployee() {
  return isAdmin ? employees.find((e) => e.uid === employeeSelect.value) : null;
}

async function loadEmployees() {
  const snapshot = await getDocs(collection(db, "acessos"));
  employees = snapshot.docs
    // Quem não tem login não tem uid: usa o ID do documento como identificador.
    .map((d) => ({ ...d.data(), uid: d.data().uid || d.id }))
    .filter((p) => p.uid && p.nomeUsuario && p.cargo && !NOT_EMPLOYEES.includes(p.cargo.trim().toLowerCase()))
    .map((p) => ({
      uid: p.uid,
      nomeUsuario: p.nomeUsuario.trim(),
      cargo: p.cargo.trim(),
      loja: String(p.loja || "").trim()
    }))
    .sort(byName);

  const current = storeSelect.value;
  const stores = allStores();
  storeSelect.replaceChildren(
    new Option("Todas as lojas", ""),
    ...stores.map((loja) => new Option(storeLabel(loja), loja))
  );
  storeSelect.value = stores.includes(current) ? current : "";
  fillEmployeeSelect();
}

function fillEmployeeSelect() {
  const current = employeeSelect.value;
  const visible = employees.filter(inStoreFilter);
  employeeSelect.replaceChildren(
    new Option("Todos (só visualizar)", ""),
    ...visible.map((e) => new Option(`${e.nomeUsuario} · ${roleLabel(e.cargo)} · ${storeLabel(e.loja)}`, e.uid))
  );
  employeeSelect.value = visible.some((e) => e.uid === current) ? current : "";
}

function listenMonth() {
  unsubscribe?.();
  records = [];
  errorMessage = "";
  loading = true;
  render();

  const filters = [where("mes", "==", monthKey())];
  if (isManager) filters.push(where("loja", "==", me.loja));
  if (!seesTeam) filters.push(where("uid", "==", me.uid));

  unsubscribe = onSnapshot(query(collection(db, "folgas"), ...filters), (snapshot) => {
    records = snapshot.docs.map((d) => d.data()).sort(byName);
    loading = false;
    render();
  }, (error) => {
    console.error("Erro ao carregar folgas:", error);
    loading = false;
    showError("Não foi possível carregar as folgas.");
  });
}

function showError(text) {
  errorMessage = text;
  render();
}

async function toggleDay(employee, day) {
  const record = records.find((r) => r.uid === employee.uid);
  const hasDay = record?.dias?.includes(day);
  errorMessage = "";

  try {
    // O onSnapshot redesenha o calendário assim que o dado muda
    await setDoc(doc(db, "folgas", `${employee.uid}_${monthKey()}`), {
      uid: employee.uid,
      nomeUsuario: employee.nomeUsuario,
      cargo: employee.cargo,
      loja: employee.loja,
      mes: monthKey(),
      dias: hasDay ? arrayRemove(day) : arrayUnion(day),
      atualizadoEm: serverTimestamp()
    }, { merge: true });
  } catch (error) {
    console.error("Erro ao salvar folga:", error);
    showError(`Não foi possível salvar a folga de ${employee.nomeUsuario}.`);
  }
}

function hintText(employee) {
  if (errorMessage) return errorMessage;
  if (loading) return "Carregando folgas...";
  if (employee) return `Toque nos dias para marcar ou desmarcar a folga de ${employee.nomeUsuario}. Salva automaticamente.`;
  if (isAdmin) return "Selecione um funcionário para marcar as folgas.";
  if (isManager) return `Folgas da equipe · ${storeLabel(me.loja)}`;
  return "Suas folgas aparecem marcadas no calendário.";
}

function render() {
  const year = shownMonth.getFullYear();
  const month = shownMonth.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const now = new Date();
  const today = now.toDateString();
  // Semana atual, de domingo a sábado
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const weekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() + 6);
  const employee = selectedEmployee();
  const visible = records.filter((r) => r.dias?.length && inStoreFilter(r)).sort(byStoreAndRole);
  const ownDays = new Set(
    employee
      ? records.find((r) => r.uid === employee.uid)?.dias
      : (seesTeam ? [] : visible.flatMap((r) => r.dias))
  );

  $("folgasMonthLabel").textContent = shownMonth.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  $("folgasHint").textContent = hintText(employee);
  $("folgasHint").classList.toggle("error", Boolean(errorMessage));

  const cells = [];
  // Espaços vazios até o dia da semana em que o mês começa
  for (let i = 0; i < shownMonth.getDay(); i++) {
    cells.push(element("span"));
  }

  const focusedDay = grid.contains(document.activeElement) ? document.activeElement.dataset.day : null;

  for (let day = 1; day <= daysInMonth; day++) {
    const people = visible.filter((r) => r.dias.includes(day));
    const isOff = ownDays.has(day);
    const cell = element(seesTeam ? "button" : "div", "folgas-day");
    cell.dataset.day = day;
    cell.append(element("span", "folgas-number", day));

    const date = new Date(year, month, day);
    if (date >= weekStart && date <= weekEnd) cell.classList.add("week");
    if (date.toDateString() === today) {
      cell.classList.add("today");
      cell.setAttribute("aria-current", "date");
    }
    if (isOff) {
      cell.classList.add("off");
      cell.append(element("span", "folgas-tag", "Folga"));
    }

    if (seesTeam) {
      cell.type = "button";
      cell.disabled = loading;
      if (employee) cell.setAttribute("aria-pressed", String(isOff));
      else if (selectedDay === day) cell.classList.add("selected");

      const others = people.filter((p) => p.uid !== employee?.uid);
      if (others.length) {
        const names = element("span", "folgas-names");
        // Até 8 nomes: 2 colunas x 4 linhas
        others.slice(0, 8).forEach((p) => {
          const chip = element("span", `folgas-chip ${storeClass(p.loja)}`, shortName(p, visible));
          if (isManagerRecord(p)) chip.classList.add("manager");
          chip.title = `${p.nomeUsuario} · ${roleLabel(p.cargo)} · ${storeLabel(p.loja)}`;
          names.append(chip);
        });
        if (others.length > 8) names.append(element("span", "folgas-more", `+${others.length - 8}`));
        cell.append(names, element("span", "folgas-count", others.length));
      }

      cell.addEventListener("click", () => {
        selectedDay = day;
        if (employee) toggleDay(employee, day);
        else render();
      });
    }
    cells.push(cell);
  }

  grid.classList.toggle("team", seesTeam);
  grid.replaceChildren(...cells);
  renderLegend();
  if (focusedDay) grid.querySelector(`[data-day="${focusedDay}"]`)?.focus();

  renderDayDetail(visible);
  renderSummary(visible);
}

// Quem folga no dia tocado (no celular os nomes não cabem na célula)
function renderDayDetail(visible) {
  const box = $("folgasDayDetail");
  box.hidden = !seesTeam || !selectedDay || loading;
  if (box.hidden) return;

  const people = visible.filter((r) => r.dias.includes(selectedDay));
  const list = element("ul", "folgas-list");
  people.forEach((p) => list.append(listItem(p.nomeUsuario, `${roleLabel(p.cargo)} · ${storeLabel(p.loja)}`, p)));

  box.replaceChildren(
    element("h4", "", `Dia ${selectedDay}`),
    people.length ? list : element("p", "folgas-empty", "Ninguém de folga neste dia.")
  );
}

function renderSummary(visible) {
  const box = $("folgasSummary");
  box.hidden = loading;
  if (loading) return;

  box.replaceChildren(
    element("h4", "", seesTeam ? "Resumo do mês" : "Suas folgas no mês"),
    visible.length
      ? (seesTeam ? teamTable(visible) : ownTable(visible))
      : element("p", "folgas-empty", "Nenhuma folga marcada neste mês.")
  );
}

const sortedDays = (days) => [...days].sort((a, b) => a - b);

// Monta a "planilha": cabeçalho + corpo, com rolagem lateral se não couber
function sheet(headers, rows) {
  const table = element("table", "folgas-table");
  const head = element("tr");
  headers.forEach((text) => head.append(element("th", "", text)));
  const thead = element("thead");
  const tbody = element("tbody");
  thead.append(head);
  tbody.append(...rows);
  table.append(thead, tbody);

  const wrapper = element("div", "folgas-sheet");
  wrapper.append(table);
  return wrapper;
}

// Uma linha por funcionário; o admin ganha um título colorido por loja
function teamTable(visible) {
  const rows = [];
  let store = null;
  visible.forEach((r) => {
    if (isAdmin && r.loja !== store) {
      store = r.loja;
      const title = element("tr", `folgas-group ${storeClass(store)}`);
      const cell = element("td", "", storeLabel(store));
      cell.colSpan = 3;
      title.append(cell);
      rows.push(title);
    }

    const row = element("tr", isManagerRecord(r) ? "manager" : "");
    const name = element("td", "", r.nomeUsuario);
    name.append(element("small", "", roleLabel(r.cargo)));

    const days = element("td");
    const list = element("div", "folgas-days");
    sortedDays(r.dias).forEach((day) => list.append(element("span", "", day)));
    days.append(list);

    row.append(name, days, element("td", "folgas-total", r.dias.length));
    rows.push(row);
  });
  return sheet(["Funcionário", "Dias de folga", "Total"], rows);
}

// Visão do próprio funcionário: uma linha por dia de folga
function ownTable(visible) {
  const rows = sortedDays(visible.flatMap((r) => r.dias)).map((day) => {
    const date = new Date(shownMonth.getFullYear(), shownMonth.getMonth(), day);
    const row = element("tr");
    row.append(
      element("td", "", date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })),
      element("td", "folgas-weekday", date.toLocaleDateString("pt-BR", { weekday: "long" }))
    );
    return row;
  });
  return sheet(["Data", "Dia da semana"], rows);
}

function listItem(title, detail, person) {
  const item = element("li");
  const name = element(person && !isManagerRecord(person) ? "span" : "strong", "folgas-person", title);
  const color = person ? storeClass(person.loja) : "";
  if (color) name.className += ` ${color}`;
  item.append(name, element("span", "", detail));
  return item;
}

function changeMonth(step) {
  shownMonth = new Date(shownMonth.getFullYear(), shownMonth.getMonth() + step, 1);
  selectedDay = null;
  listenMonth();
}

async function openFolgas() {
  window.setActivePanelPage?.("folgas");
  shownMonth = firstDayOfMonth(new Date());
  selectedDay = null;
  $("folgasFilters").hidden = !isAdmin;
  listenMonth();

  if (isAdmin) {
    try {
      await loadEmployees();
      render();
    } catch (error) {
      console.error("Erro ao carregar funcionários:", error);
      showError("Não foi possível carregar a lista de funcionários.");
    }
  }
}

if (me) {
  $("folgasButton")?.addEventListener("click", openFolgas);
  $("closeFolgas")?.addEventListener("click", () => window.setActivePanelPage?.("dashboard"));
  $("folgasPrevMonth")?.addEventListener("click", () => changeMonth(-1));
  $("folgasNextMonth")?.addEventListener("click", () => changeMonth(1));
  storeSelect?.addEventListener("change", () => {
    fillEmployeeSelect();
    render();
  });
  employeeSelect?.addEventListener("change", () => {
    errorMessage = "";
    render();
  });
}
