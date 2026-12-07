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
  if (!loja) return "Sem loja";
  return /^\d+$/.test(loja) ? `Loja ${loja}` : loja;
}

function roleLabel(cargo) {
  return ROLE_LABELS[(cargo || "").toLowerCase()] || cargo;
}

const byName = (a, b) => a.nomeUsuario.localeCompare(b.nomeUsuario, "pt-BR");

function inStoreFilter(person) {
  return !isAdmin || !storeSelect.value || person.loja === storeSelect.value;
}

function selectedEmployee() {
  return isAdmin ? employees.find((e) => e.uid === employeeSelect.value) : null;
}

async function loadEmployees() {
  const snapshot = await getDocs(collection(db, "acessos"));
  employees = snapshot.docs
    .map((d) => d.data())
    .filter((p) => p.uid && p.nomeUsuario && p.cargo && !NOT_EMPLOYEES.includes(p.cargo.trim().toLowerCase()))
    .map((p) => ({
      uid: p.uid,
      nomeUsuario: p.nomeUsuario.trim(),
      cargo: p.cargo.trim(),
      loja: String(p.loja || "").trim()
    }))
    .sort(byName);

  const current = storeSelect.value;
  const stores = [...new Set(employees.map((e) => e.loja).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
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
  const today = new Date().toDateString();
  const employee = selectedEmployee();
  const visible = records.filter((r) => r.dias?.length && inStoreFilter(r));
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

    if (new Date(year, month, day).toDateString() === today) {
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
        others.slice(0, 3).forEach((p) => names.append(element("span", "folgas-chip", p.nomeUsuario)));
        if (others.length > 3) names.append(element("span", "folgas-more", `+${others.length - 3}`));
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

  grid.replaceChildren(...cells);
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
  people.forEach((p) => list.append(listItem(p.nomeUsuario, `${roleLabel(p.cargo)} · ${storeLabel(p.loja)}`)));

  box.replaceChildren(
    element("h4", "", `Dia ${selectedDay}`),
    people.length ? list : element("p", "folgas-empty", "Ninguém de folga neste dia.")
  );
}

function renderSummary(visible) {
  const box = $("folgasSummary");
  box.hidden = loading;
  if (loading) return;

  const list = element("ul", "folgas-list");
  visible.forEach((r) => {
    const days = [...r.dias].sort((a, b) => a - b).join(", ");
    const who = seesTeam ? `${r.nomeUsuario} · ${storeLabel(r.loja)}` : "Dias";
    list.append(listItem(who, days));
  });

  box.replaceChildren(
    element("h4", "", seesTeam ? "Resumo do mês" : "Suas folgas no mês"),
    visible.length ? list : element("p", "folgas-empty", "Nenhuma folga marcada neste mês.")
  );
}

function listItem(title, detail) {
  const item = element("li");
  item.append(element("strong", "", title), element("span", "", detail));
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
