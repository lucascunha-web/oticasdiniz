import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app-check.js";
import { collection, collectionGroup, doc, getDoc, getDocs, getFirestore, initializeFirestore, persistentLocalCache, query, where, addDoc, updateDoc, increment, serverTimestamp, onSnapshot, documentId, setDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { getAuth, signOut, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { loadVerifiedAccessProfile } from "./access-profile.js";

const firebaseConfig = {
  apiKey: "AIzaSyBwE1WFYWOHBZPXhapa-td7NxA3Ndx-P2w",
  authDomain: "diniz-5e4af.firebaseapp.com",
  projectId: "diniz-5e4af",
  storageBucket: "diniz-5e4af.firebasestorage.app",
  messagingSenderId: "473285890866",
  appId: "1:473285890866:web:3715d02b32fac942a37d2b",
  measurementId: "G-4HBMBK0GWD"
};

// Evita erro de inicialização duplicada
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
if (["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
  window.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
}
if (!window.__firebaseAppCheckInitialized) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider("6LftKsgtAAAAANrwLKRA-fyJEw-ZKWsTPyTwz_KA"),
    isTokenAutoRefreshEnabled: true
  });
  window.__firebaseAppCheckInitialized = true;
}
const auth = getAuth(app);

// Inicializa o Firestore com o novo sistema de cache (evita erros de "already started")
let db;
try {
  db = initializeFirestore(app, { localCache: persistentLocalCache() });
} catch (e) {
  db = getFirestore(app);
}

const verifiedAccess = await loadVerifiedAccessProfile(auth, db);
if (!verifiedAccess) {
  window.location.href = "login.html";
  throw new Error("Acesso negado: autenticação ou perfil ausente.");
}
const { profile: accessProfile } = verifiedAccess;
const user = accessProfile.nomeUsuario;
localStorage.removeItem("usuarioCargo");
localStorage.removeItem("usuarioLoja");
sessionStorage.setItem("usuarioLogado", user);
sessionStorage.setItem("usuarioCargo", accessProfile.cargo);
sessionStorage.setItem("usuarioLoja", accessProfile.loja);

// Store unsubscribe functions for real-time listeners
let unsubscribeSellerMetrics = null;

// Global variables to store day configurations for daily goal calculations
let globalDiasTrabalhados = 1;
let globalFeriados = 4;

const role = accessProfile.cargo;

// --- Gerenciamento de Tema (Dark Mode) ---
const themeCheckbox = document.getElementById("themeCheckbox");
const applyTheme = (theme) => {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("theme", theme);
  if (themeCheckbox) {
    themeCheckbox.checked = theme === "dark";
  }
  const activeBtn = document.querySelector(".store-tab-btn.active");
  const storeId = activeBtn ? activeBtn.innerText.trim() : "GERAL";
  const container = document.getElementById("storeChartContainer");
  if (container && container.style.display !== "none") {
    renderStoreHistoryChart(storeId);
  }
};

// Inicialização do tema
const savedTheme = localStorage.getItem("theme");
const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
const initialTheme = savedTheme || (systemPrefersDark ? "dark" : "light");

applyTheme(initialTheme);
themeCheckbox?.addEventListener("change", (event) => {
  applyTheme(event.currentTarget.checked ? "dark" : "light");
});

if (!user) {
  window.location.href = "login.html";
}

const normalizedRole = normalizeText(role);
const isSeller = ["vendedor", "vendedor_caixa"].includes(normalizedRole);
const isAdmin = ["admin", "administrador"].includes(normalizedRole);
const isManager = normalizedRole === "gerente";
const canViewDashboard = isAdmin || isManager;
const canSwitchRanking = ["admin", "administrador", "gerente"].includes(normalizedRole);
const monthKey = getCurrentMonthKey();
const rankings = {};
let managerSellerProfiles = [];
let managerTeamLoadError = null;

const metrics = {
  faturamento: {
    label: "Faturamento",
    format: formatCurrency,
    sort: "desc"
  },
  ticketMedio: {
    label: "Ticket Medio",
    format: formatCurrency,
    sort: "desc"
  },
  desconto: {
    label: "Desconto",
    format: formatPercent,
    sort: "asc"
  },
  vendas: {
    label: "N de Vendas",
    format: formatInteger,
    sort: "desc"
  },
  avaliacoes: {
    label: "Avaliacoes",
    format: formatInteger,
    sort: "desc"
  }
};

document.getElementById("userName").textContent = formatName(user || "Usuario");
document.getElementById("mobileUserName").textContent = formatName(user || "Usuario");
document.getElementById("userRole").textContent =
  normalizedRole === "vendedor_caixa" ? "Vendedor/Caixa"
    : normalizedRole === "estoquista_caixa" ? "Estoquista/Caixa"
    : normalizedRole === "funcionario" ? "Funcionário"
    : accessProfile.cargo;
document.getElementById("monthLabel").textContent = `Referencia ${formatMonth(monthKey)}`;

if (!isSeller) {
  document.getElementById("sellerIndicators").hidden = true;
}

if (isManager) {
  document.body.classList.add("manager-view");
  document.getElementById("managerSellerSection").hidden = false;
  document.getElementById("managerSection").style.display = "block";
}

if (!canSwitchRanking) {
  document.getElementById("rankingSwitch").hidden = true;
}
document.getElementById("dashboardNavButton").hidden = !canViewDashboard;

document.getElementById("rankingSwitch").addEventListener("change", (event) => {
  renderRanking(event.target.value);
});

document.getElementById("profileAvatar").addEventListener("click", () => {
  toggleProfileMenu();
});

document.getElementById("announcementsButton").addEventListener("click", () => {
  setActivePanelPage("documents");
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".profile-menu")) {
    setProfileMenu(false);
  }

});

document.getElementById("changePasswordButton")?.addEventListener("click", async () => {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    alert("Você precisa estar logado para alterar sua senha.");
    return;
  }

  const novaSenha = prompt("Digite sua nova senha:");
  if (!novaSenha || !novaSenha.trim()) return;

  const senhaTrim = novaSenha.trim();
  const authSenha = senhaTrim.length < 6 ? senhaTrim.padEnd(6, "0") : senhaTrim;

  try {
    await updatePassword(currentUser, authSenha);
    alert("Sua senha foi alterada com sucesso!");
  } catch (err) {
    if (err.code === "auth/requires-recent-login") {
      alert("Por medida de segurança, faça login novamente no sistema antes de alterar sua senha.");
    } else {
      alert("Erro ao alterar senha: " + err.message);
    }
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try { await signOut(auth); } catch(e){}
  sessionStorage.clear();
  localStorage.removeItem("usuarioLogado");
  localStorage.removeItem("usuarioCargo");
  window.location.href = "login.html";
});

loadPanel();

// Escuta comunicados em tempo real (Cache-friendly)
listenAnnouncements();

// --- Sistema de Treinamentos ---
const trainingsButton = document.getElementById("trainingsButton");
const trainingsPanel = document.getElementById("trainingsPanel");
const moduleSelect = document.getElementById("moduleSelect");
const lessonsGrid = document.getElementById("lessonsGrid");

trainingsButton?.addEventListener("click", (e) => {
  e.preventDefault();
  setActivePanelPage("trainings");
  loadTrainings();
});

document.getElementById("closeTrainings")?.addEventListener("click", () => {
  setActivePanelPage("dashboard");
});

let trainingModules = []; // Cache para os módulos

async function loadTrainings() {
  if (trainingModules.length > 0) return; // Evita recarregar se já tiver os dados

  lessonsGrid.innerHTML = "<p class='empty-state'>Carregando módulos...</p>";

  try {
    const querySnapshot = await getDocs(collection(db, "treinamentos"));
    if (querySnapshot.empty) {
      lessonsGrid.innerHTML = "<p class='empty-state'>Nenhum treinamento disponível.</p>";
      return;
    }

    trainingModules = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Popula o dropdown
    moduleSelect.innerHTML = trainingModules
      .map(mod => `<option value="${mod.id}">${mod.titulo || "Módulo sem Título"}</option>`)
      .join("");

    // Carrega as aulas do primeiro módulo por padrão
    if (trainingModules.length > 0) {
      renderLessonsForModule(trainingModules[0].id);
    }

    // Adiciona o listener para trocas no dropdown
    moduleSelect.addEventListener("change", (e) => renderLessonsForModule(e.target.value));

  } catch (error) {
    console.error("Erro ao carregar treinamentos:", error);
    lessonsGrid.innerHTML = "<p class='empty-state'>Erro ao carregar dados do Firebase.</p>";
  }
}

async function renderLessonsForModule(moduleId) {
  lessonsGrid.innerHTML = "<p class='empty-state'>Carregando aulas...</p>";
  const apostilaLink = document.getElementById("apostilaLink");

  const selectedModule = trainingModules.find(m => m.id === moduleId);
  if (selectedModule && selectedModule.apostila) {
    apostilaLink.href = selectedModule.apostila;
    apostilaLink.style.display = "inline-flex";
  } else {
    apostilaLink.style.display = "none";
  }

  try {
    const aulasSnap = await getDocs(collection(db, "treinamentos", moduleId, "Aulas"));
    if (aulasSnap.empty) {
      lessonsGrid.innerHTML = "<p class='empty-state'>Nenhuma aula encontrada para este módulo.</p>";
      return;
    }

    const aulas = aulasSnap.docs.map(doc => doc.data()).sort((a, b) => a.nome.localeCompare(b.nome, undefined, { numeric: true }));
    lessonsGrid.innerHTML = aulas.map(aula => `
      <div class="lesson-card" onclick="window.openLessonVideo('${aula.nome}', '${aula.url}')">
        ${aula.nome}
      </div>
    `).join("");
  } catch (error) {
    console.error("Erro ao carregar aulas do módulo:", error);
    lessonsGrid.innerHTML = "<p class='empty-state'>Erro ao carregar aulas.</p>";
  }
}

window.openLessonVideo = (nome, url) => {
  const modal = document.getElementById("videoModal");
  const iframe = document.getElementById("videoIframe");
  document.getElementById("videoTitle").textContent = nome;
  
  // Formata URL do Google Drive para modo preview (incorporável)
  let embedUrl = url;
  if (url.includes("drive.google.com")) {
    embedUrl = url.replace(/\/view.*$/, "/preview").replace(/\/edit.*$/, "/preview");
  }

  iframe.src = embedUrl;
  modal.style.display = "flex";
  document.body.classList.add("modal-open");
};

document.getElementById("closeVideoModal")?.addEventListener("click", () => {
  document.getElementById("videoModal").style.display = "none";
  document.getElementById("videoIframe").src = "";
  if (!trainingsPanel.classList.contains("open")) {
    document.body.classList.remove("modal-open");
  }
});

const roleNorm = normalizeText(role);
const isControlRole = ["admin", "administrador", "estoquista", "estoquista_caixa"].includes(roleNorm);
// Cargo "funcionario": só visualiza (sem reservar, separar, cancelar ou ajustar lentes)
const isViewer = roleNorm === "funcionario";

// --- Sistema de Notificação de Reservas (Real-time) ---
if (isControlRole) {
  const qReservas = query(collection(db, "reserva"), where("status", "==", "AGUARDANDO"));
  let firstLoad = true;

  onSnapshot(qReservas, (snapshot) => {
    const count = snapshot.size;
    updatePendingReservationsUI(count);

    // Notifica sonoramente se uma nova reserva chegar após o carregamento inicial
    if (!firstLoad && !snapshot.metadata.hasPendingWrites && snapshot.docChanges().some(c => c.type === "added")) {
      playNotificationSound();
    }
    firstLoad = false;
  });
}

function updatePendingReservationsUI(count) {
  // 1. Atualiza o botão no Menu Superior (Header)
  const stockBtn = document.getElementById("stockButton");
  if (stockBtn) {
    let badge = stockBtn.querySelector(".notification-badge");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "notification-badge";
        stockBtn.appendChild(badge);
      }
      badge.textContent = count;
    } else if (badge) {
      badge.remove();
    }
  }

  // 2. Atualiza o botão dentro do painel de Lentes
  const viewResBtn = document.getElementById("btnViewReservas");
  if (viewResBtn) {
    viewResBtn.innerHTML = `Visualizar Reservas AGUARDANDO ${count > 0 ? `(${count})` : ''} 📋`;
    viewResBtn.classList.toggle("pending-alert", count > 0);
  }
}

function playNotificationSound() {
  // Som de notificação sutil
  const audio = new Audio("https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3");
  audio.play().catch(() => console.log("O navegador bloqueou o autoplay do som. Interaja com a página primeiro."));
}

// --- Lógica de Lentes de Estoque ---
const stockButton = document.getElementById("stockButton");
const stockPanel = document.getElementById("stockPanel");
const stockCardContainer = document.getElementById("stockCardContainer");
const stockAdminSection = document.getElementById("stockAdminSection");
const reservasListPanel = document.getElementById("reservasListPanel");
const closeStock = document.getElementById("closeStock");
const osModal = document.getElementById("osModal");
let pendingReservation = null;

stockButton?.addEventListener("click", (e) => {
  e.preventDefault();
  setActivePanelPage("stock");
  populateStockSelects();
  
  // Se for ADM/Estoquista, expande o card e mostra a coluna lateral
  if (isControlRole && stockCardContainer && stockAdminSection) {
    stockCardContainer.classList.add("admin-view");
    stockAdminSection.style.display = "block";
    populateBalancoSelects();
  }
});

closeStock?.addEventListener("click", () => {
  setActivePanelPage("dashboard");
  stockCardContainer.classList.remove("admin-view");
  stockAdminSection.style.display = "none";
});

// --- Lógica de Alternância de Lentes (Barras) ---
// --- Lógica de Abas do Balanço de Estoque ---
document.addEventListener("click", (e) => {
  if (e.target.classList.contains("balanco-tab")) {
    const btn = e.target;
    document.querySelectorAll(".balanco-tab").forEach(t => t.classList.remove("active"));
    btn.classList.add("active");

    const val = btn.dataset.value;
    const input = document.getElementById("balancoTipo");
    if (input) {
      input.value = val;
      fetchCurrentBalanco();
    }
  }
});

// Fechar painel de reservas
document.getElementById("closeReservasList")?.addEventListener("click", () => {
  reservasListPanel.classList.remove("open");
  if (!stockPanel.classList.contains("open")) {
    document.body.classList.remove("modal-open");
  }
});

function populateBalancoSelects() {
  const esf = document.getElementById("balancoEsferico");
  const cil = document.getElementById("balancoCilindrico");
  if (!esf || esf.options.length > 0) return;
  
  const optionsEsferico = [];
  for (let i = 4; i >= -4; i -= 0.25) optionsEsferico.push(formatGrade(i));
  const optionsCilindrico = [];
  for (let i = 0; i >= -2; i -= 0.25) optionsCilindrico.push(formatGrade(i));

  esf.innerHTML = optionsEsferico.map(val => `<option value="${val}">${val}</option>`).join("");
  cil.innerHTML = optionsCilindrico.map(val => `<option value="${val}">${val}</option>`).join("");
  
  esf.value = "0.00";
  cil.value = "0.00";
  fetchCurrentBalanco();
}

async function fetchCurrentBalanco() {
  const tipo = document.getElementById("balancoTipo").value;
  const esf = document.getElementById("balancoEsferico").value;
  const cil = document.getElementById("balancoCilindrico").value;
  const docId = `${tipo}_E${esf}_C${cil}`;
  
  const container = document.querySelector(".balanco-card");
  if (container) {
    container.classList.remove("type-AR", "type-FILTRO_AZUL", "type-ZEISS");
    container.classList.add(`type-${tipo}`);
  }

  const snap = await getDoc(doc(db, "estoque", docId));
  const qtyInput = document.getElementById("balancoQty");
  if (qtyInput) qtyInput.value = snap.exists() ? snap.data().quantidade : 0;
}

// Listeners para atualizar os dados do balanço ao trocar o grau
document.getElementById("balancoEsferico")?.addEventListener("change", fetchCurrentBalanco);
document.getElementById("balancoCilindrico")?.addEventListener("change", fetchCurrentBalanco);

document.getElementById("btnUpdateBalanco")?.addEventListener("click", async () => {
  const tipo = document.getElementById("balancoTipo").value;
  const esf = document.getElementById("balancoEsferico").value;
  const cil = document.getElementById("balancoCilindrico").value;
  const qty = Number(document.getElementById("balancoQty").value);
  const docId = `${tipo}_E${esf}_C${cil}`;

  try {
    await updateDoc(doc(db, "estoque", docId), { 
      quantidade: qty, 
      atualizadoEm: serverTimestamp() 
    });
    alert("Quantidade atualizada com sucesso!");
    
    // Se a grade estiver aberta atrás, atualiza a visualização
    if (document.getElementById("stockResults").innerHTML !== "") {
        document.getElementById("btnConsultarEstoque").click();
    }
  } catch (e) { 
    console.error(e);
    alert("Erro ao atualizar o estoque."); 
  }
});

function populateStockSelects() {
  const esfericos = [];
  for (let i = 4; i >= -4; i -= 0.25) esfericos.push(formatGrade(i));
  
  const cilindricos = [];
  for (let i = 0; i >= -2; i -= 0.25) cilindricos.push(formatGrade(i));

  const selectsEsferico = document.querySelectorAll("#odEsferico, #oeEsferico");
  const selectsCilindrico = document.querySelectorAll("#odCilindrico, #oeCilindrico");

  const populate = (list, options) => {
    list.forEach(select => {
      if (select.options.length === 0) {
        select.innerHTML = options.map(val => `<option value="${val}">${val}</option>`).join("");
        // Default para 0.00
        select.value = "0.00";
      }
    });
  };

  populate(selectsEsferico, esfericos);
  populate(selectsCilindrico, cilindricos);
}

function formatGrade(value) {
  if (value === 0) return "0.00";
  const sign = value > 0 ? "+" : "";
  return sign + value.toFixed(2);
}

document.getElementById("btnConsultarEstoque")?.addEventListener("click", async () => {
  const resultsContainer = document.getElementById("stockResults");
  const btn = document.getElementById("btnConsultarEstoque");
  
  const od = { esf: document.getElementById("odEsferico").value, cil: document.getElementById("odCilindrico").value };
  const oe = { esf: document.getElementById("oeEsferico").value, cil: document.getElementById("oeCilindrico").value };

  btn.disabled = true;
  btn.textContent = "Consultando...";
  resultsContainer.innerHTML = "<p style='text-align:center'>Buscando informações...</p>";

  try {
    const brands = [
      { key: "AR", label: "Anti-Reflexo", img: "ar.jpg" },
      { key: "FILTRO_AZUL", label: "Filtro Azul", img: "filtroazul.jpg" },
      { key: "ZEISS", label: "Zeiss", img: "zeiss.png" }
    ];

    const fetchBrandResults = async (brand) => {
      const idOD = `${brand.key}_E${od.esf}_C${od.cil}`;
      const idOE = `${brand.key}_E${oe.esf}_C${oe.cil}`;

      const [snapOD, snapOE] = await Promise.all([
        getDoc(doc(db, "estoque", idOD)),
        getDoc(doc(db, "estoque", idOE))
      ]);

      const qtyOD = snapOD.exists() ? snapOD.data().quantidade : 0;
      const qtyOE = snapOE.exists() ? snapOE.data().quantidade : 0;

      const isSameLens = idOD === idOE;
      const canReserve = isSameLens ? (qtyOD >= 2) : (qtyOD >= 1 && qtyOE >= 1);

      return `
        <div class="brand-stock-card">
          <div class="brand-visual">
            <img src="${brand.img}" alt="${brand.label}">
            <div>
              <h4>${brand.label}</h4>
              <button class="btn-reserve-item ${!canReserve ? 'disabled' : ''}" 
                ${canReserve && !isViewer ? `onclick="window.openReserveModal('${brand.key}', '${brand.label}', '${idOD}', '${idOE}')"` : ''}>
                ${canReserve ? (isViewer ? 'Disponível' : 'Reservar') : 'Indisponível'}
              </button>
            </div>
          </div>
          <div class="brand-qty-row">
            <div class="qty-col">
              <span class="label">OD</span>
              <span class="value ${qtyOD > 0 ? 'has-stock' : 'empty'}">${qtyOD}</span>
            </div>
            <div class="qty-col">
              <span class="label">OE</span>
              <span class="value ${qtyOE > 0 ? 'has-stock' : 'empty'}">${qtyOE}</span>
            </div>
          </div>
        </div>
      `;
    };

    const resultsHtml = await Promise.all(brands.map(fetchBrandResults));
    resultsContainer.innerHTML = resultsHtml.join("");

  } catch (error) {
    console.error("Erro na consulta:", error);
    resultsContainer.innerHTML = "<p style='color:var(--red)'>Erro ao consultar o banco de dados.</p>";
  } finally {
    btn.disabled = false;
    btn.textContent = "Consultar Disponibilidade";
  }
});

// Função Global para Relatórios (Matriz)
window.generateMatrixReport = async (tipo) => {
  try {
    // Otimização: Busca apenas as lentes da marca selecionada (Ex: AR_...)
    const q = query(collection(db, "estoque"), where("__name__", ">=", tipo + "_"), where("__name__", "<", tipo + "_\uf8ff"));
    const snapshot = await getDocs(q);
    const data = {};
    snapshot.docs.forEach(d => { data[d.id] = d.data().quantidade; });

    const esfericos = [];
    for (let i = 4; i >= -4; i -= 0.25) esfericos.push(i);
    const cilindricos = [];
    for (let i = 0; i >= -2; i -= 0.25) cilindricos.push(i);

    const format = (v) => (v === 0 ? "0.00" : (v > 0 ? "+" : "") + v.toFixed(2));

    let html = `<div id="reportPrintArea">
      <h2 style="text-align:center">Relatório de Estoque: ${tipo.replace('_', ' ')}</h2>
      <table class="print-matrix">
        <thead><tr><th>ESF / CIL</th>${cilindricos.map(c => `<th>${format(c)}</th>`).join('')}</tr></thead>
        <tbody>`;

    esfericos.forEach(e => {
      html += `<tr><td><strong>${format(e)}</strong></td>`;
      cilindricos.forEach(c => {
        const id = `${tipo}_E${format(e)}_C${format(c)}`;
        const qty = data[id] || 0;
        const cls = qty < 2 ? 'qty-low' : (qty > 5 ? 'qty-high' : '');
        html += `<td class="${cls}">${qty}</td>`;
      });
      html += `</tr>`;
    });

    html += `</tbody></table></div>`;

    const printWindow = window.open('', '_blank');
    printWindow.document.write(`<html><head><title>Relatório ${tipo}</title>`);
    printWindow.document.write(`<style>
      body { font-family: sans-serif; padding: 20px; }
      .print-matrix { width: 100%; border-collapse: collapse; font-size: 8pt; }
      .print-matrix th, .print-matrix td { border: 1px solid #ccc; padding: 4px; text-align: center; }
      .qty-low { background-color: #ffcccc !important; color: #cc0000; font-weight: bold; }
      .qty-high { background-color: #ccffcc !important; color: #006600; font-weight: bold; }
      th { background: #eee; }
    </style></head><body>${html}</body></html>`);
    printWindow.document.close();
    setTimeout(() => { printWindow.print(); }, 500);

  } catch (e) { 
    console.error(e);
    alert("Erro ao gerar relatório."); 
  }
};

// Modais e Ações de Reserva
window.openReserveModal = (brandKey, brandLabel, idOD, idOE) => {
  pendingReservation = { brandKey, brandLabel, idOD, idOE };
  osModal.style.display = "flex";
  document.body.classList.add("modal-open");
};

document.getElementById("closeOSModal")?.addEventListener("click", () => {
  osModal.style.display = "none";
  if (!stockPanel.classList.contains("open")) {
    document.body.classList.remove("modal-open");
  }
});

document.getElementById("confirmReserveAction")?.addEventListener("click", async () => {
  const os = document.getElementById("osNumberInput").value.trim();
  if (!os) return alert("É obrigatório informar o número da OS.");

  try {
    // Verificar se OS já existe
    const q = query(collection(db, "reserva"), where("os", "==", os));
    const osSnap = await getDocs(q);
    const hasActive = osSnap.docs.some(d => d.data().status !== "CANCELADO");
    if (hasActive) return alert("Este número de OS já possui uma reserva ativa.");

    await addDoc(collection(db, "reserva"), {
      ...pendingReservation,
      os,
      usuario: user,
      status: "AGUARDANDO",
      dataReserva: serverTimestamp()
    });

    alert("Reserva realizada com sucesso!");
    osModal.style.display = "none";
    document.getElementById("osNumberInput").value = "";
    document.getElementById("btnConsultarEstoque").click(); // Atualiza grade
  } catch (e) {
    alert("Erro ao salvar reserva.");
  }
});

const brandImages = {
  AR: "ar.jpg",
  FILTRO_AZUL: "filtroazul.jpg",
  ZEISS: "zeiss.png"
};

const parseGrau = (id) => {
  // Procura pelas partes que começam com 'E' e 'C' para evitar erros com
  // nomes de marcas que contêm underscore, como 'FILTRO_AZUL'.
  const parts = id.split('_');
  const esfPart = parts.find(p => p.startsWith('E'));
  const cilPart = parts.find(p => p.startsWith('C'));

  return { esf: esfPart?.replace('E', '') || '', cil: cilPart?.replace('C', '') || '' };
};

document.getElementById("btnViewReservas")?.addEventListener("click", async () => {
  reservasListPanel.classList.add("open");
  document.body.classList.add("modal-open");
  const container = document.getElementById("reservasItemsContainer");
  container.innerHTML = "Carregando...";

  try {
    // Filtra apenas status AGUARDANDO conforme solicitado
    const q = query(collection(db, "reserva"), where("status", "==", "AGUARDANDO"));
    
    const snap = await getDocs(q);
    const reservas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    
    // Se não for admin/estoquista, vê apenas as suas em AGUARDANDO
    const filtered = isControlRole || isViewer ? reservas : reservas.filter(r => r.usuario === user);

    if (!filtered.length) {
      container.innerHTML = "<p class='empty-state'>Nenhuma reserva AGUARDANDO no momento.</p>";
      return;
    }

    container.innerHTML = filtered.map(r => {
      const grauOD = parseGrau(r.idOD);
      const grauOE = parseGrau(r.idOE);
      const imageUrl = brandImages[r.brandKey] || 'placeholder.jpg';
      
      return `
        <div class="reserva-item-card">
          <div class="reserva-main-info">
            <img src="${imageUrl}" alt="${r.brandLabel}" class="reserva-brand-img">
            <div class="reserva-details">
              <div class="reserva-header">
                <strong>OS: ${r.os}</strong>
                <span class="reserva-badge status-${r.status.toLowerCase()}">${r.status}</span>
              </div>
              <div class="reserva-sub-details">
                <span>${r.brandLabel}</span>
                <span>Por: <strong>${r.usuario}</strong></span>
              </div>
            </div>
          </div>
          <div class="reserva-grau-grid">
            <div class="grau-cell"><span class="eye-label">OD</span><span class="grau-label">ESF</span><strong>${grauOD.esf}</strong></div>
            <div class="grau-cell"><span class="grau-label">CIL</span><strong>${grauOD.cil}</strong></div>
            <div class="grau-cell"><span class="eye-label">OE</span><span class="grau-label">ESF</span><strong>${grauOE.esf}</strong></div>
            <div class="grau-cell"><span class="grau-label">CIL</span><strong>${grauOE.cil}</strong></div>
          </div>
          <div class="reserva-footer">
            ${isControlRole ? `
              <button class="btn-separate" onclick="window.separateAction('${r.id}', '${r.idOD}', '${r.idOE}')">Separar Estoque</button>
            ` : ''}
            ${isViewer ? '' : `<button class="btn-cancel-reserva" onclick="window.cancelReserva('${r.id}')">Cancelar</button>`}
          </div>
        </div>
      `;
    }).join("");
  } catch (e) { container.innerHTML = "Erro ao carregar."; }
});

window.separateAction = async (resId, idOD, idOE) => {
  if (!confirm("Confirmar a saída desta lente do estoque?")) return;
  try {
    await updateDoc(doc(db, "estoque", idOD), { quantidade: increment(-1) });
    await updateDoc(doc(db, "estoque", idOE), { quantidade: increment(-1) });
    await updateDoc(doc(db, "reserva", resId), { status: "RESERVADO" });
    alert("Estoque atualizado e item marcado como RESERVADO!");
    document.getElementById("btnViewReservas").click();
  } catch (e) { alert("Erro ao processar saída."); }
};

window.cancelReserva = async (resId) => {
  if (!confirm("Deseja cancelar esta reserva?")) return;
  try {
    await updateDoc(doc(db, "reserva", resId), { status: "CANCELADO" });
    document.getElementById("btnViewReservas").click();
  } catch (e) { alert("Erro ao cancelar."); }
};

// Navegação entre as páginas e menu lateral responsivo
const tabelasToggle = document.getElementById("tabelasToggle");
const tabelasDropdown = document.getElementById("tabelasDropdown");
const menuToggle = document.getElementById("mobileMenuToggle");
const navBackdrop = document.getElementById("navBackdrop");
const panelSidebar = document.getElementById("panelSidebar");
const isMobileNavigation = window.matchMedia("(max-width: 900px)");

function setSidebarOpen(isOpen) {
  if (isMobileNavigation.matches) {
    panelSidebar.classList.toggle("open", isOpen);
    return;
  }

  document.body.classList.toggle("sidebar-collapsed", !isOpen);
}

function updateSidebarToggle(isOpen) {
  menuToggle?.classList.toggle("open", isOpen);
  menuToggle?.setAttribute("aria-expanded", String(isOpen));
  menuToggle?.setAttribute(
    "aria-label",
    isMobileNavigation.matches
      ? (isOpen ? "Fechar menu" : "Abrir menu")
      : (isOpen ? "Ocultar barra lateral" : "Mostrar barra lateral")
  );
}

function setActivePanelPage(page, keepSidebarOpen = false) {
  if (page === "dashboard" && !canViewDashboard) {
    page = "sellers";
  }

  const pages = document.querySelectorAll("[data-page-view]");
  pages.forEach((pageElement) => {
    const isActive = pageElement.dataset.pageView === page;
    pageElement.classList.toggle("active", isActive);
    pageElement.classList.toggle("open", isActive);
    pageElement.hidden = !isActive;
  });

  document.querySelectorAll(".top-nav [data-page]").forEach((button) => {
    button.classList.toggle("active", button.dataset.page === page);
  });
  document.getElementById("announcementsButton").setAttribute("aria-expanded", String(page === "documents"));
  if (!keepSidebarOpen) closeMobileMenu();
}

window.setActivePanelPage = setActivePanelPage;

function closeMobileMenu() {
  if (panelSidebar?.classList.contains("open")) {
    setSidebarOpen(false);
    updateSidebarToggle(false);
    navBackdrop?.classList.remove("active");
  }
}

navBackdrop?.addEventListener("click", closeMobileMenu);

menuToggle?.addEventListener("click", (e) => {
  e.stopPropagation();
  if (isMobileNavigation.matches) {
    const isOpen = !panelSidebar.classList.contains("open");
    setSidebarOpen(isOpen);
    updateSidebarToggle(isOpen);
    navBackdrop?.classList.toggle("active", isOpen);
    return;
  }

  const isOpen = document.body.classList.contains("sidebar-collapsed");
  setSidebarOpen(isOpen);
  const isCollapsed = !isOpen;
  updateSidebarToggle(!isCollapsed);
});

isMobileNavigation.addEventListener("change", () => {
  panelSidebar?.classList.remove("open");
  document.body.classList.remove("sidebar-collapsed");
  navBackdrop?.classList.remove("active");
  updateSidebarToggle(!isMobileNavigation.matches);
});

document.querySelector('.top-nav [data-page="dashboard"]')?.addEventListener("click", () => {
  setActivePanelPage("dashboard");
});

document.querySelector('.top-nav [data-page="sellers"]')?.addEventListener("click", () => {
  setActivePanelPage("sellers");
});

setActivePanelPage(canViewDashboard ? "dashboard" : "sellers");
updateSidebarToggle(!isMobileNavigation.matches);

document.addEventListener("click", (e) => {
  if (panelSidebar?.classList.contains("open") && !panelSidebar.contains(e.target) && !menuToggle?.contains(e.target)) {
    closeMobileMenu();
  }
});

tabelasToggle?.addEventListener("click", (e) => {
  e.stopPropagation();
  const isExpanded = tabelasDropdown.classList.toggle("show");
  tabelasToggle.setAttribute("aria-expanded", String(isExpanded));
  tabelasToggle.classList.toggle("active", isExpanded);
});

document.querySelectorAll("#tabelasDropdown button").forEach(btn => {
  btn.addEventListener("click", () => {
    const type = btn.dataset.type;
    openTabelasPanel(type);
  });
});

// Unsubscribe all listeners on logout
document.getElementById("logoutButton").addEventListener("click", async () => {
  if (unsubscribeSellerMetrics) unsubscribeSellerMetrics();
  try { await signOut(auth); } catch(e){}
  localStorage.removeItem("usuarioLogado");
  localStorage.removeItem("usuarioCargo");
  localStorage.removeItem("usuarioLoja");
  sessionStorage.clear();
  window.location.href = "login.html";
});

async function loadPanel() {
  setRankingLoading();
  if (isManager) {
    document.getElementById("activeStoreDisplay").innerHTML =
      `<p class="empty-state">Carregando indicadores da loja ${escapeHtml(accessProfile.loja)}...</p>`;
    document.getElementById("managerSellerCards").innerHTML =
      `<p class="empty-state">Carregando equipe da loja...</p>`;
  }

  // Fetch global day configurations from the 'GERAL' store document
  try {
    const geralRef = doc(db, "lojas", "GERAL");
    const geralSnap = await getDoc(geralRef);
    if (geralSnap.exists()) {
      const data = geralSnap.data();
      globalDiasTrabalhados = Number(data.diasTrabalhados ?? 1);
      globalFeriados = Number(data.feriados ?? 4);
    }
  } catch (e) { console.error("Erro ao carregar configurações globais de dias:", e); }
  try {
    if (isSeller) {
      // Fetch seller profile once only if the user is a seller
      const currentSeller = await getSellerProfile(user);
      setProfilePhoto(currentSeller.photo);
    }

    const sellersMap = {};

    if (isManager) {
      try {
        managerSellerProfiles = await loadManagerSellerProfiles();
      } catch (error) {
        managerTeamLoadError = error;
        console.error("Erro ao carregar os perfis da equipe do gerente:", error);
      }
    }

    // Fotos são complementares; uma falha nessa lista não deve bloquear os indicadores do gerente.
    try {
      const sellersSnap = await getDocs(collection(db, "vendedores"));
      sellersSnap.forEach(doc => sellersMap[doc.id] = doc.data());
    } catch (error) {
      console.error("Erro ao carregar perfis de vendedores:", error);
    }

    // Setup real-time listener for seller metrics
    if (unsubscribeSellerMetrics) {
      unsubscribeSellerMetrics(); // Unsubscribe from previous listener if any
    }

    const curMonthKey = getCurrentMonthKey();
    const prevMonthKey = getPreviousMonthKey();

    const qSellerMetrics = query(collectionGroup(db, "metricas"));

    let initialLoadComplete = false;

    unsubscribeSellerMetrics = onSnapshot(qSellerMetrics, (snapshot) => {
      // Fallback para o mês anterior se não houver dados no mês atual para vendedores
      const hasCurrentMonthData = snapshot.docs.some(d => d.id === curMonthKey && d.ref.path.includes("vendedores/"));
      const displayMonth = hasCurrentMonthData ? curMonthKey : prevMonthKey;

      document.getElementById("monthLabel").textContent = `Referencia ${formatMonth(displayMonth)}`;

      const allSellerMetrics = snapshot.docs
        .filter((metricDoc) => {
          const sellerRef = metricDoc.ref.parent.parent;
          const sellerId = sellerRef?.id;
          
          const isCurrentMonth = metricDoc.id === curMonthKey;
          const isActive = sellersMap[sellerId]?.ativo !== false;

          return metricDoc.id === displayMonth && 
                 sellerRef?.parent.id === "vendedores" &&
                 (isActive || !isCurrentMonth); // No mês atual respeita o status, no histórico mostra se houver dados
        })
        .map((metricDoc) => {
          const sellerId = metricDoc.ref.parent.parent.id;
          const sellerData = sellersMap[sellerId] || {};
          return normalizeMetricRecord(sellerId, metricDoc.data(), sellerData);
        });

      Object.keys(metrics).forEach((metricKey) => {
        rankings[metricKey] = buildRanking(allSellerMetrics, metricKey);
      });

      if (isSeller) {
        const sellerMetrics = allSellerMetrics.find(m => normalizeText(m.name) === normalizeText(user));
        if (sellerMetrics) {
          renderSellerIndicators(sellerMetrics);
        } else {
          console.warn(`No metrics found for current seller ${user} for month ${monthKey}`);
          // Optionally clear or set default indicators if no metrics found
          // For example: renderSellerIndicators(normalizeMetricRecord(user, {}));
        }
      }

      if (isManager) {
        renderManagerSellerCards(allSellerMetrics, sellersMap);
      }

      renderRanking("faturamento"); // Render default ranking
      if (canSwitchRanking && !isSeller) {
        renderStoreRankingData(snapshot).catch(error => {
          console.error("Erro ao processar métricas das lojas:", error);
          if (isManager) {
            document.getElementById("activeStoreDisplay").innerHTML =
              `<p class="empty-state">Não foi possível carregar os indicadores da loja.</p>`;
          }
        });
      }

      // Esconde o loader após a primeira carga de dados
      if (!initialLoadComplete) {
        const loader = document.getElementById("loaderOverlay");
        if (loader) {
          loader.classList.add("hidden");
        }
        initialLoadComplete = true;
      }
    }, (error) => {
      console.error("Erro ao carregar métricas e rankings em tempo real:", error);
      document.getElementById("rankingTable").innerHTML = `
        <p class="empty-state">Nao foi possivel carregar os dados do ranking agora.</p>
      `;
      if (isManager) {
        document.getElementById("activeStoreDisplay").innerHTML =
          `<p class="empty-state">Não foi possível carregar os indicadores da loja.</p>`;
        document.getElementById("managerSection").style.display = "block";
        renderManagerSellerCards([], sellersMap);
      }
      // Esconde o loader mesmo em caso de erro para não travar a tela
      document.getElementById("loaderOverlay")?.classList.add("hidden");
    });

  } catch (error) {
    console.error("Erro ao carregar painel (inicial):", error);
    document.getElementById("rankingTable").innerHTML = `
      <p class="empty-state">Nao foi possivel carregar os dados do ranking agora.</p>
    `;
    // Esconde o loader mesmo em caso de erro para não travar a tela
    document.getElementById("loaderOverlay")?.classList.add("hidden");
  }
}

async function getSellerMetrics(sellerName) {
  // This function is still used by renderSellerIndicators, but now the data comes from the allSellerMetrics array
  // It's better to get the seller's metrics from the `allSellerMetrics` array that `onSnapshot` provides.
  // For now, keeping it as getDoc for direct fetch if needed, but it might become redundant.
  const metricRef = doc(db, "vendedores", sellerName, "metricas", monthKey);
  const metricSnap = await getDoc(metricRef);

  if (!metricSnap.exists()) {
    return normalizeMetricRecord(sellerName, {});
  }

  return normalizeMetricRecord(sellerName, metricSnap.data());
}

async function getSellerProfile(sellerName) {
  const sellerRef = doc(db, "vendedores", sellerName);
  const sellerSnap = await getDoc(sellerRef);

  if (!sellerSnap.exists()) {
    return { photo: "" };
  }

  return {
    photo: normalizePhotoUrl(sellerSnap.data().foto || "")
  };
}

function normalizeMetricRecord(name, data, sellerData = {}) {
  return {
    name,
    photo: normalizePhotoUrl(sellerData.foto || ""),
    avaliacoes: Number(data.avaliacoes ?? 0),
    desconto: Number(data.desconto ?? 0),
    faturamento: Number(data.faturamento ?? 0),
    projeção: Number(data.projeção ?? 0),
    metaComissao: Number(data.metaComissao ?? 0),
    metaFaturamento: Number(data.metaFaturamento ?? 0),
    ticketMedio: Number(data.ticketMedio ?? 0),
    vendas: Number(data.vendas ?? 0)
  };
}

function buildRanking(records, metricKey) {
  const direction = metrics[metricKey].sort;

  return [...records]
    .sort((a, b) => {
      const comparison = Number(a[metricKey]) - Number(b[metricKey]);
      return direction === "asc" ? comparison : comparison * -1;
    })
    .map((record, index) => ({
      ...record,
      position: index + 1
    }));
}

function getSellerDailyGoal(sellerMetrics) {
  const faturamento = Number(sellerMetrics.faturamento);
  const metaFaturamento = Number(sellerMetrics.metaFaturamento);
  if (faturamento >= metaFaturamento && metaFaturamento > 0) {
    return {
      label: "Saldo da Meta",
      value: `+${formatCurrency(faturamento - metaFaturamento)}`,
      isMetaHit: true
    };
  }

  const [year, month] = monthKey.split("-").map(Number);
  const totalDays = new Date(year, month, 0).getDate();
  const remainingDays = totalDays - globalFeriados - globalDiasTrabalhados;
  const dailyGoal = remainingDays > 0
    ? Math.max(0, (metaFaturamento - faturamento) / remainingDays)
    : 0;

  return {
    label: "Meta Diária Atual",
    value: formatCurrency(dailyGoal),
    isMetaHit: false
  };
}

function renderSellerIndicators(sellerMetrics) {
  Object.entries(metrics).forEach(([metricKey, config]) => {
    const metricElement = document.querySelector(`[data-metric="${metricKey}"]`);
    const rankElement = document.querySelector(`[data-rank="${metricKey}"]`);
    const statusElement = document.querySelector(`[data-status="${metricKey}"]`);
    const pctElement = document.querySelector(`[data-pct="${metricKey}"]`);
    const rankingItem = rankings[metricKey]?.find((item) => normalizeText(item.name) === normalizeText(user));

    if (metricElement) metricElement.textContent = config.format(sellerMetrics[metricKey]);
    if (rankElement) rankElement.textContent = rankingItem ? `Minha Posição ${rankingItem.position}º` : "Minha Posição --";

    const active = isStatusActive(metricKey, sellerMetrics);
    let statusText = getStatusText(metricKey, active);

    if (metricKey === "faturamento") {
      const dailyGoal = getSellerDailyGoal(sellerMetrics);
      const metaDiariaElem = document.querySelector(`[data-metric="metaDiaria"]`);
      const metaDiariaLabelElem = document.querySelector(`[data-label="metaDiaria"]`);

      if (metaDiariaElem) {
        metaDiariaElem.textContent = dailyGoal.value;
        metaDiariaElem.style.color = dailyGoal.isMetaHit ? "var(--green)" : "";
      }
      if (metaDiariaLabelElem) metaDiariaLabelElem.textContent = dailyGoal.label;

      if (dailyGoal.isMetaHit) {
        statusText = "Meta Batida";
        if (statusElement) {
          statusElement.style.background = "#3182ce";
          statusElement.classList.remove("inactive");
        }
      } else {
        if (statusElement) {
          statusElement.style.background = ""; 
          statusElement.classList.toggle("inactive", !active);
        }
      }
      
      // Removemos a exibição do status e porcentagem no faturamento conforme solicitado
      if (statusElement) statusElement.hidden = true;
      if (pctElement) pctElement.hidden = true;

    } else {
      if (statusElement) {
        statusElement.textContent = statusText;
        statusElement.hidden = !statusText || metricKey === 'avaliacoes'; // Oculta para avaliações
        statusElement.style.background = "";
        statusElement.classList.toggle("inactive", Boolean(statusText) && !active);
      }

      if (pctElement) {
        pctElement.hidden = true;
      }
    }
  });
}

function renderManagerSellerCards(allSellerMetrics, sellersMap) {
  const container = document.getElementById("managerSellerCards");
  if (!container) return;

  if (managerTeamLoadError) {
    container.innerHTML = `
      <p class="empty-state">
        As regras do Firestore não permitem consultar os vendedores vinculados a esta loja.
        Solicite a liberação de leitura dos perfis de acesso da própria loja.
      </p>
    `;
    return;
  }

  const profiles = managerSellerProfiles
    .filter(profile =>
      ["vendedor", "vendedor_caixa"].includes(normalizeText(profile.cargo)) &&
      isSameStoreId(profile.loja, accessProfile.loja) &&
      typeof profile.nomeUsuario === "string" &&
      profile.nomeUsuario.trim()
    )
    .filter((profile, index, list) =>
      list.findIndex(candidate => normalizeText(candidate.nomeUsuario) === normalizeText(profile.nomeUsuario)) === index
    );

  if (!profiles.length) {
    container.innerHTML = `<p class="empty-state">Nenhum vendedor está vinculado a esta loja.</p>`;
    return;
  }

  const sellers = profiles
    .map(profile => {
      const name = profile.nomeUsuario.trim();
      const sellerId = Object.keys(sellersMap).find(id => normalizeText(id) === normalizeText(name));
      const sellerData = sellerId ? sellersMap[sellerId] : {};
      if (sellerData.ativo === false) return null;

      const record = allSellerMetrics.find(item => normalizeText(item.name) === normalizeText(name));
      if (!record) return null;
      return { ...record, name, photo: normalizePhotoUrl(sellerData.foto || record.photo || "") };
    })
    .filter(Boolean)
    .sort((a, b) => normalizeText(a.name).localeCompare(normalizeText(b.name)));

  if (!sellers.length) {
    container.innerHTML = `<p class="empty-state">Nenhum vendedor ativo está vinculado a esta loja.</p>`;
    return;
  }

  container.innerHTML = sellers.map(seller => {
    const dailyGoal = getSellerDailyGoal(seller);
    return `
      <article class="manager-seller-card">
        <header class="manager-seller-header">
          <div class="manager-seller-photo">
            ${seller.photo ? `<img src="${escapeHtml(seller.photo)}" alt="">` : "<span></span>"}
          </div>
          <h3>${escapeHtml(formatName(seller.name))}</h3>
        </header>
        <div class="manager-seller-stats">
          <div class="manager-seller-stat-row">
            <span>${escapeHtml(dailyGoal.label)}</span>
            <strong>${escapeHtml(dailyGoal.value)}</strong>
            <span class="manager-seller-meta-note">Diária</span>
          </div>
          ${Object.entries(metrics).map(([metricKey, config]) => {
            const rankingItem = rankings[metricKey]?.find(item => normalizeText(item.name) === normalizeText(seller.name));
            return `
              <div class="manager-seller-stat-row">
                <span>${escapeHtml(config.label)}</span>
                <strong>${escapeHtml(config.format(seller[metricKey]))}</strong>
                <span class="manager-seller-rank">Geral <b>${rankingItem ? `${rankingItem.position}º` : "--"}</b></span>
              </div>
            `;
          }).join("")}
        </div>
      </article>
    `;
  }).join("");
}

function renderRanking(metricKey) {
  const ranking = rankings[metricKey] || [];
  const config = metrics[metricKey];
  const table = document.getElementById("rankingTable");
  const isFat = metricKey === "faturamento";

  document.getElementById("rankingTitle").textContent = `Ranking de ${config.label}`;

  if (!ranking.length) {
    table.innerHTML = `<p class="empty-state">Nenhum dado de ${config.label.toLowerCase()} encontrado para este mes.</p>`;
    return;
  }

  const values = ranking.map((item) => Number(item[metricKey]));
  const maxValue = Math.max(...values, 1);
  const minValue = Math.min(...values, 0);

  table.innerHTML = ranking
    .map((item) => {
      const width = getProgressWidth(item[metricKey], minValue, maxValue, config.sort);
      const active = isStatusActive(metricKey, item);
      const statusText = getStatusText(metricKey, active);
      const current = normalizeText(item.name) === normalizeText(user);
      
      let valueContent = "";
      let progressHtml = "";

      if (isFat) {
        const fat = Number(item.faturamento);
        const metaC = Number(item.metaComissao);
        const metaF = Number(item.metaFaturamento);
        
        // Lógica da Barra Proporcional à Meta
        const pctMeta = metaF > 0 ? (fat / metaF) * 100 : 0;
        const barColorClass = fat >= metaF ? "bar-goal" : (fat >= metaC ? "bar-comm" : "");

        valueContent = `
          <div class="ranking-info-cols">
            <div class="ranking-col-item"><span>Faturamento</span><strong>${config.format(fat)}</strong></div>
            <div class="ranking-col-item"><span>Projeção</span><strong>${formatCurrency(item.projeção || 0)}</strong></div>
          </div>`;

        progressHtml = `
          <div class="ranking-track goal-track">
            <div class="ranking-progress ${barColorClass}" style="width: ${Math.min(pctMeta, 100)}%"></div>
            <div class="marker-point progress-point ${barColorClass}" style="left: ${Math.min(pctMeta, 100)}%"></div>
            <div class="performance-badge" style="left: ${Math.min(pctMeta, 100)}%">${pctMeta.toFixed(0)}%</div>
          </div>`;
      } else {
        valueContent = `
          <div class="ranking-value">
            <strong>${config.format(item[metricKey])}</strong>
            ${statusText ? `<span class="${active ? "active" : "inactive"}">${statusText}</span>` : ""}
          </div>`;
        
        progressHtml = `
          <div class="ranking-track">
            <div class="ranking-progress" style="width: ${width}%"></div>
          </div>`;
      }

      return `
        <article class="ranking-item ${getPodiumClass(item.position)} ${current ? "current-user" : ""}">
          <div class="ranking-row ${isFat ? 'fat-mode' : ''}" style="margin-bottom: 15px;">
            <strong class="ranking-position">${formatPosition(item.position)}</strong>
            <div class="ranking-photo">
              ${item.photo ? `<img src="${item.photo}" alt="">` : "<span></span>"}
            </div>
            <div class="ranking-name">${formatName(item.name)}${current ? " (Voce)" : ""}</div>
            ${valueContent}
          </div>
          ${progressHtml}
        </article>
      `;
    })
    .join("");
}

function setRankingLoading() {
  document.getElementById("rankingTable").innerHTML = `<p class="empty-state">Carregando ranking...</p>`;
}

function isStatusActive(metricKey, record) {
  if (metricKey === "avaliacoes") {
    return Number(record.avaliacoes) >= 10;
  }

  if (metricKey !== "faturamento") {
    return false;
  }

  return Number(record.faturamento) > Number(record.metaComissao) && Number(record.metaComissao) > 0;
}

function getStatusText(metricKey, active) {
  if (metricKey === "avaliacoes") {
    return active ? "Ativado" : "Desativado";
  }

  if (metricKey === "faturamento") {
    return active ? "Comissao ativada" : "Comissao nao ativada";
  }

  return "";
}

function getProgressWidth(value, minValue, maxValue, sort) {
  const numericValue = Number(value);

  if (maxValue === minValue) {
    return 100;
  }

  if (sort === "asc") {
    return Math.max(((maxValue - numericValue) / (maxValue - minValue)) * 100, 8);
  }

  return Math.max((numericValue / maxValue) * 100, 8);
}

function getPodiumClass(position) {
  if (position === 1) return "gold";
  if (position === 2) return "silver";
  if (position === 3) return "bronze";
  return "";
}

function formatPosition(position) {
  if (position === 1) return "1º";
  if (position === 2) return "2º";
  if (position === 3) return "3º";
  return `${position}º`;
}

function getCurrentMonthKey() {
  const now = new Date();
  // No dia 1, o "mês atual" para o sistema ainda é o mês que acabou de fechar
  if (now.getDate() === 1) {
    now.setMonth(now.getMonth() - 1);
  }
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function getPreviousMonthKey() {
  const now = new Date();
  // Se for dia 1, precisamos recuar dois meses (um pelo ajuste do 'atual' e outro para o 'anterior')
  if (now.getDate() === 1) {
    now.setMonth(now.getMonth() - 1);
  }
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(value) {
  const [year, month] = value.split("-");
  return `${month}/${year}`;
}

function setProfilePhoto(photoUrl) {
  if (!photoUrl) {
    return;
  }

  document.getElementById("profilePhoto").innerHTML = `<img src="${photoUrl}" alt="">`;
}

function listenAnnouncements() {
  const list = document.getElementById("announcementsList");
  
  // onSnapshot usa o cache local e só gasta leitura se houver mudança real
  onSnapshot(collection(db, "comunicados"), (snapshot) => {
    const announcements = snapshot.docs
      .map((announcementDoc) => announcementDoc.data())
      .filter((announcement) => announcement.Titulo || announcement.URL);

    if (!announcements.length) {
      list.innerHTML = "<p>Nenhum comunicado disponível.</p>";
      return;
    }

    list.innerHTML = announcements.map((announcement) => {
      const title = escapeHtml(announcement.Titulo || "Comunicado");
      const url = String(announcement.URL || "#").trim();
      return `
        <a class="announcement-item" href="${url}" target="_blank" rel="noopener noreferrer">
          <strong>${title}</strong>
          <span>Abrir comunicado</span>
        </a>
      `;
    }).join("");
  });
}

function toggleProfileMenu() {
  const avatar = document.getElementById("profileAvatar");
  setProfileMenu(avatar.getAttribute("aria-expanded") !== "true");
}

function setProfileMenu(isOpen) {
  document.getElementById("profileAvatar").setAttribute("aria-expanded", String(isOpen));
  document.getElementById("profileDropdown").classList.toggle("open", isOpen);
}

function normalizePhotoUrl(value) {
  const photoUrl = String(value || "").trim();

  if (!photoUrl) {
    return "";
  }

  const driveMatch = photoUrl.match(/(?:\/d\/|id=)([-\w]{20,})/);

  if (driveMatch) {
    return `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w240`;
  }

  return photoUrl;
}

function formatName(value) {
  return String(value)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeText(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function isSameStoreId(first, second) {
  const normalizeStoreId = value => {
    const normalized = normalizeText(value);
    const storeNumber = normalized.match(/^(?:loja\s*)?(\d+)$/);
    return storeNumber ? String(Number(storeNumber[1])) : normalized;
  };

  return normalizeStoreId(first) === normalizeStoreId(second);
}

function formatCurrency(value) {
  return Number(value).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function formatPercent(value) {
  return `${Number(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}%`;
}

function formatInteger(value) {
  return Number(value).toLocaleString("pt-BR");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

let cachedTabelasList = null;
async function openTabelasPanel(type) {
  const sidebarLinks = document.getElementById("tabelasBrandLinks");
  
  document.querySelectorAll("#tabelasDropdown [data-type]").forEach((button) => {
    button.classList.toggle("active", button.dataset.type === type);
  });
  sidebarLinks.innerHTML = `<p class="table-brand-empty">Carregando arquivos...</p>`;

  try {
    if (!cachedTabelasList) {
      const snapshot = await getDocs(collection(db, "tabelas"));
      cachedTabelasList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    }
    const filterCod = type === "codigos";
    
    const filtered = cachedTabelasList.filter(t => {
      const idLower = t.id.toLowerCase();
      return filterCod ? idLower.includes("cod") : !idLower.includes("cod");
    });

    if (!filtered.length) {
      sidebarLinks.innerHTML = `<p class="table-brand-empty">Nenhum arquivo disponível.</p>`;
      return;
    }

    const entries = filtered.map(t => {
      const label = t.id.replace(/cod$/i, "").toUpperCase();
      const url = t.URL || "#";
      const normalizedId = String(t.id).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      const brand = normalizedId.includes("zeiss") ? "ZEISS"
        : normalizedId.includes("hoya") ? "HOYA"
        : normalizedId.includes("essilor") ? "ESSILOR"
        : normalizedId.includes("cardapio") ? "CARDÁPIO"
        : "";
      const logoByBrand = { ZEISS: "zeiss.png", HOYA: "hoya.png", ESSILOR: "essilor.png", "CARDÁPIO": "ICON.png" };
      const logo = logoByBrand[brand];
      return { label, url, brand, logo };
    });

    sidebarLinks.innerHTML = entries.map(({ label, url, brand, logo }) => `
      <a class="table-brand-link" href="${url}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(label)}">
        ${logo
          ? `<img src="${logo}" alt="" loading="lazy">`
          : `<span class="table-brand-fallback">PDF</span>`}
        <span>${escapeHtml(label)}</span>
      </a>
    `).join("");

  } catch (error) {
    console.error("Erro ao carregar tabelas:", error);
    sidebarLinks.innerHTML = `<p class="table-brand-empty">Erro ao carregar os arquivos.</p>`;
  }
}

document.addEventListener("click", (event) => {
  if (!event.target.closest(".nav-dropdown")) {
    tabelasDropdown?.classList.remove("show");
    tabelasToggle?.setAttribute("aria-expanded", "false");
    tabelasToggle?.classList.remove("active");
  }
});

let cachedStores = [];
let cachedLojasConfigMap = null;

async function loadManagerSellerProfiles() {
  const snapshot = await getDocs(query(
    collection(db, "acessos"),
    where("loja", "==", accessProfile.loja),
    where("cargo", "in", ["vendedor", "vendedor_caixa"])
  ));

  return snapshot.docs
    .map(accessDoc => accessDoc.data())
    .filter(profile =>
      isSameStoreId(profile.loja, accessProfile.loja) &&
      typeof profile.nomeUsuario === "string" &&
      profile.nomeUsuario.trim()
    );
}

async function renderStoreRankingData(snapshot) {
  const section = document.getElementById("managerSection");
  const tabs = document.getElementById("storeTabs");
  const rankingList = document.getElementById("storeRankingList");

  if (!section || !tabs || !rankingList) return;

  const curMonthKey = monthKey;
  const prevMonthKey = getPreviousMonthKey();
  // Reutiliza cache de configurações de lojas para economizar leituras no Firestore.
  if (!cachedLojasConfigMap) {
    try {
      const lojasSnap = await getDocs(collection(db, "lojas"));
      cachedLojasConfigMap = {};
      lojasSnap.forEach(d => cachedLojasConfigMap[d.id] = d.data());
    } catch (error) {
      console.error("Erro ao carregar configurações das lojas:", error);
      cachedLojasConfigMap = {};
    }
  }
  const configMap = cachedLojasConfigMap;
  const storeMetricDocs = snapshot.docs.filter(metricDoc =>
    metricDoc.ref.path.startsWith("lojas/")
  );
  const mapStoreMetric = metricDoc => {
    const id = metricDoc.ref.parent.parent.id;
    const config = configMap[id] || {};
    return {
      id,
      ...metricDoc.data(),
      diasTrabalhados: config.diasTrabalhados,
      feriados: config.feriados
    };
  };

  if (isManager) {
    const managerStoreMetricDoc = storeMetricDocs.find(metricDoc =>
      metricDoc.id === curMonthKey &&
      isSameStoreId(metricDoc.ref.parent.parent.id, accessProfile.loja)
    ) || storeMetricDocs.find(metricDoc =>
      metricDoc.id === prevMonthKey &&
      isSameStoreId(metricDoc.ref.parent.parent.id, accessProfile.loja)
    );

    if (managerStoreMetricDoc) {
      renderStoreIndicators(mapStoreMetric(managerStoreMetricDoc));
    } else {
      document.getElementById("activeStoreDisplay").innerHTML = `
        <p class="empty-state">Não há indicadores disponíveis para a loja ${escapeHtml(accessProfile.loja)} em ${formatMonth(curMonthKey)} ou ${formatMonth(prevMonthKey)}.</p>
      `;
    }
  }

  const hasCurrentMonthData = storeMetricDocs.some(metricDoc => metricDoc.id === curMonthKey);
  const targetMonth = hasCurrentMonthData ? curMonthKey : prevMonthKey;
  const allMetrics = storeMetricDocs
    .filter(metricDoc => metricDoc.id === targetMonth)
    .map(mapStoreMetric);

  const individualStores = allMetrics.filter(store => store.id !== "GERAL");
  if (allMetrics.length === 0) {
    if (isManager) section.style.display = "block";
    else section.style.display = "none";
    return;
  }

  let geralStore = allMetrics.find(store => store.id === "GERAL")
    || { id: "GERAL", desconto: 0, mkp: 0, ticketMedio: 0 };
  const geralConfig = configMap["GERAL"] || {};
  geralStore.diasTrabalhados = geralConfig.diasTrabalhados;
  geralStore.feriados = geralConfig.feriados;

  const totals = individualStores.reduce((acc, store) => ({
    faturamento: acc.faturamento + Number(store.faturamento || 0),
    vendas: acc.vendas + Number(store.vendas || 0),
    projeção: acc.projeção + Number(store.projeção || 0),
    metaFaturamento: acc.metaFaturamento + Number(store.metaFaturamento || 0)
  }), { faturamento: 0, vendas: 0, projeção: 0, metaFaturamento: 0 });

  geralStore.faturamento = totals.faturamento;
  geralStore.vendas = totals.vendas;
  geralStore.projeção = totals.projeção;
  geralStore.metaFaturamento = totals.metaFaturamento;
  cachedStores = [geralStore, ...individualStores];

  const rankingData = [...individualStores].sort((a, b) =>
    Number(b.faturamento || 0) - Number(a.faturamento || 0)
  );
  rankingList.innerHTML = rankingData.map((store, index) => {
    const fat = Number(store.faturamento || 0);
    const mCom = Number(store.metaComissao || 0);
    const mFat = Number(store.metaFaturamento || 0);
    const isCommActive = fat >= mCom && mCom > 0;
    const isMetaHit = fat >= mFat && mFat > 0;

    return `
      <div class="rank-card-white">
        <div class="r-header">
          <span class="r-pos-badge">${index + 1}</span>
          <span class="r-store-name">${store.id}</span>
        </div>
        <div class="r-featured">${formatCurrency(fat)}</div>
        <div class="r-sub-info">Comissão: ${formatCurrency(mCom)}</div>
        <div class="r-sub-info">Meta: ${formatCurrency(mFat)}</div>
        <div class="r-footer-badges">
          ${isMetaHit
            ? '<span class="s-badge blue">Meta Batida</span>'
            : (isCommActive ? '<span class="s-badge green">Comissão Ativa</span>' : '<span class="s-badge red">Comissão não ativa</span>')}
        </div>
      </div>
    `;
  }).join("");

  if (isManager) {
    tabs.innerHTML = "";
  } else {
    const tabOrder = [geralStore, ...individualStores.sort((a, b) => a.id.localeCompare(b.id))];
    tabs.innerHTML = tabOrder.map(store => `
      <button class="store-tab-btn ${store.id === "GERAL" ? "active" : ""}" onclick="window.switchStoreView('${store.id}')">
        ${store.id}
      </button>
    `).join("");
    window.switchStoreView("GERAL");
  }

  section.style.display = "block";
}

window.switchStoreView = (storeId) => {
  const store = cachedStores.find(s => normalizeText(s.id) === normalizeText(storeId));
  if (!store) return;
  if (isManager && (
    store.id === "GERAL" ||
    !isSameStoreId(store.id, accessProfile.loja)
  )) return;

  // Atualiza estado visual dos botões
  document.querySelectorAll(".store-tab-btn").forEach(btn => {
    btn.classList.toggle("active", btn.innerText.trim() === storeId);
  });

  renderStoreIndicators(store);

  if (isManager) {
    document.getElementById("storeChartContainer").style.display = "none";
  } else {
    renderStoreHistoryChart(store.id);
  }
};

function renderStoreIndicators(store) {
  const metaF = Number(store.metaFaturamento || 0);
  const fat = Number(store.faturamento || 0);
  const isMetaHit = fat >= metaF && metaF > 0;

  let metaDiariaLabel = "Meta Diária Atual";
  let metaDiariaValue = 0;

  if (isMetaHit) {
    const saldo = fat - metaF;
    metaDiariaLabel = "Saldo da Meta";
    metaDiariaValue = `+${formatCurrency(saldo)}`;
  } else {
    const [year, month] = monthKey.split("-").map(Number);
    const totalDays = new Date(year, month, 0).getDate();
    const dTrab = Number(store.diasTrabalhados || globalDiasTrabalhados);
    const fer = Number(store.feriados || globalFeriados);
    const diasFaltam = totalDays - fer - dTrab;
    const valor = diasFaltam > 0 ? Math.max(0, (metaF - fat) / diasFaltam) : 0;
    metaDiariaValue = formatCurrency(valor);
  }

  const display = document.getElementById("activeStoreDisplay");

  display.innerHTML = `
    <div class="ind-group featured">
      <span>Faturamento</span>
      <strong>${formatCurrency(store.faturamento || 0)}</strong>
    </div>
    <div class="ind-group featured ${isMetaHit ? 'featured-green' : ''}">
      <span>${metaDiariaLabel}</span>
      <strong>${metaDiariaValue}</strong>
    </div>
    <div class="ind-group">
      <span>N de Vendas</span>
      <strong>${formatInteger(store.vendas || 0)}</strong>
    </div>
    <div class="ind-group">
      <span>Desconto</span>
      <strong>${formatPercent(store.desconto || 0)}</strong>
    </div>
    <div class="ind-group">
      <span>MKP</span>
      <strong>${Number(store.mkp || 0).toFixed(2)}</strong>
    </div>
    <div class="ind-group">
      <span>Ticket Médio</span>
      <strong>${formatCurrency(store.ticketMedio || 0)}</strong>
    </div>
    <div class="ind-group featured-green">
      <span>Projeção</span>
      <strong>${formatCurrency(store.projeção || 0)}</strong>
    </div>
  `;
}

function createProportionalScale(goal) {
  if (goal <= 0) {
    return {
      scaleMap: [],
      transformValue: value => value
    };
  }

  // Define os pontos percentuais da escala: 0, 80, 90, 100 (Meta), 115 (Prata), 130 (Ouro), 145 (Diamante)
  const percentages = [0, 80, 90, 100, 115, 130, 145];
  
  // Mapeia os pontos percentuais para os valores em R$
  const scaleMap = percentages.map(p => (p / 100) * goal);

  // Função para transformar um valor de faturamento (R$) em um ponto na escala artificial (0 a 6)
  const transformValue = (value) => {
    // Encontra o intervalo em que o valor se encaixa
    for (let i = 1; i < scaleMap.length; i++) {
      if (value <= scaleMap[i]) {
        const lowerBound = scaleMap[i - 1];
        const upperBound = scaleMap[i];
        const range = upperBound - lowerBound;
        const progress = range > 0 ? (value - lowerBound) / range : 0;
        // O valor na escala artificial é o índice do limite inferior mais a proporção dentro do intervalo
        return (i - 1) + progress;
      }
    }
    // Se o valor for maior que 145% da meta (Diamante), ele fica no topo da escala
    return scaleMap.length - 1;
  };

  return { scaleMap, transformValue };
}

let historyChartInstance = null;

async function renderStoreHistoryChart(storeId) {
  const container = document.getElementById("storeChartContainer");
  const canvas = document.getElementById("storeHistoryChart");
  const faturamentoAcumuladoEl = document.getElementById("faturamentoAcumulado");
  const faturamentoMedioEl = document.getElementById("faturamentoMedio");

  if (!container || !canvas || !faturamentoAcumuladoEl || !faturamentoMedioEl) return;

  container.style.display = "block";
  faturamentoAcumuladoEl.textContent = "Calculando...";
  faturamentoMedioEl.textContent = "Calculando...";

  if (historyChartInstance) {
    historyChartInstance.destroy();
  }

  try {
    let historicalData = [];
    let collectionPath;

    if (storeId === "GERAL") {
      // Para GERAL, precisamos buscar e somar os dados de todas as lojas
      const storesSnap = await getDocs(query(collection(db, "lojas"), where(documentId(), "!=", "GERAL")));
      const storeIds = storesSnap.docs.map(d => d.id);
      
      const allMetricsPromises = storeIds.map(id => getDocs(collection(db, "lojas", id, "metricas")));
      const allMetricsSnaps = await Promise.all(allMetricsPromises);

      const monthlyTotals = {}; // { "2024-05": { faturamento: X, metaFaturamento: Y }, ... }

      allMetricsSnaps.forEach(storeMetricsSnap => {
        storeMetricsSnap.forEach(doc => {
          const month = doc.id;
          const data = doc.data();
          if (!monthlyTotals[month]) {
            monthlyTotals[month] = { faturamento: 0, metaFaturamento: 0 };
          }
          monthlyTotals[month].faturamento += Number(data.faturamento || 0);
          monthlyTotals[month].metaFaturamento += Number(data.metaFaturamento || 0);
        });
      });

      historicalData = Object.keys(monthlyTotals).map(month => ({
        month,
        faturamento: monthlyTotals[month].faturamento,
        metaFaturamento: monthlyTotals[month].metaFaturamento
      }));

    } else {
      // Para uma loja individual
      const metricsSnap = await getDocs(collection(db, "lojas", storeId, "metricas"));
      historicalData = metricsSnap.docs.map(doc => ({ month: doc.id, ...doc.data() }));
    }

    historicalData.sort((a, b) => a.month.localeCompare(b.month));

    // Calcula e exibe o faturamento acumulado e médio
    const faturamentoAcumulado = historicalData.reduce((acc, data) => acc + (Number(data.faturamento) || 0), 0);
    const numeroDeMeses = historicalData.length;
    const faturamentoMedio = numeroDeMeses > 0 ? faturamentoAcumulado / numeroDeMeses : 0;

    faturamentoAcumuladoEl.textContent = formatCurrency(faturamentoAcumulado);
    faturamentoMedioEl.textContent = formatCurrency(faturamentoMedio);

    // Busca a meta do mês ATUAL para usar como referência constante no gráfico
    const currentStoreData = cachedStores.find(s => s.id === storeId);
    const currentMonthGoal = currentStoreData ? currentStoreData.metaFaturamento || 0 : 0;
    const yAxisOptions = {
      type: 'linear',
    };

    let faturamentoData;
    const labels = historicalData.map(d => formatMonth(d.month));

    if (currentMonthGoal > 0) {
      const { scaleMap, transformValue } = createProportionalScale(currentMonthGoal);
      faturamentoData = historicalData.map(d => transformValue(d.faturamento || 0));

      yAxisOptions.min = 0; // Mínimo da escala artificial
      yAxisOptions.max = scaleMap.length - 1; // Máximo da escala artificial (6 para Diamante 145%)
      yAxisOptions.ticks = {
        stepSize: 1, // Pula de 1 em 1 na escala artificial (0, 1, 2, 3, 4, 5, 6)
        callback: function(value) {
          // Exibe apenas os valores monetários formatados
          if (Number.isInteger(value) && value >= 0 && value < scaleMap.length) {
            return formatCurrency(scaleMap[value]);
          }
          return ''; // Oculta ticks intermediários se houver
        },
        font: function(context) {
          // Destaque em negrito para Meta (3), Prata (4), Ouro (5) e Diamante (6)
          if (context.tick && context.tick.value >= 3) return { weight: 'bold' };
        },
        color: (context) => {
          const isDarkNow = document.documentElement.getAttribute("data-theme") === "dark";
          const defaultColor = isDarkNow ? '#cbd5e1' : '#475569';
          if (!context.tick) return defaultColor;
          const val = context.tick.value;
          if (val === 3) return isDarkNow ? '#60a5fa' : '#2563EB'; // Meta 100%
          if (val === 4) return isDarkNow ? '#94a3b8' : '#64748b'; // Prata 115%
          if (val === 5) return isDarkNow ? '#fbbf24' : '#d97706'; // Ouro 130%
          if (val === 6) return isDarkNow ? '#38bdf8' : '#0284c7'; // Diamante 145%
          return defaultColor;
        }
      };
    } else {
      // Comportamento padrão se não houver meta
      faturamentoData = historicalData.map(d => d.faturamento || 0);
      yAxisOptions.beginAtZero = true;
      yAxisOptions.ticks = {
        callback: (value) => formatCurrency(value),
        color: () => document.documentElement.getAttribute("data-theme") === "dark" ? '#cbd5e1' : '#475569'
      };
    }

    const datasets = [
      {
        label: 'Faturamento',
        data: faturamentoData,
        fill: true,
        backgroundColor: 'rgba(107, 114, 128, 0.1)', // Preenchimento cinza mais escuro
        tension: 0.3, // Restaura a curvatura da linha
        borderColor: (context) => {
          const chart = context.chart;
          const { ctx, chartArea } = chart;
          if (!chartArea) return null; // Gradiente só pode ser criado quando a área do gráfico existe
          
          const metaValue = (currentMonthGoal > 0) ? 3 : -1;
          if (metaValue === -1) return 'rgba(215, 25, 32, 1)'; // Cor padrão se não há meta
          
          const metaY = chart.scales.y.getPixelForValue(metaValue);
          const chartHeight = chartArea.bottom - chartArea.top;
          if (!Number.isFinite(metaY) || !Number.isFinite(chartHeight) || chartHeight <= 0) {
            return 'rgba(215, 25, 32, 1)';
          }
          const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          
          const transitionPoint = Math.max(0, Math.min(1, (metaY - chartArea.top) / chartHeight));
          
          gradient.addColorStop(0, '#2563EB'); // Cor de cima (acima da meta)
          gradient.addColorStop(transitionPoint, '#2563EB');
          gradient.addColorStop(transitionPoint, 'rgba(215, 25, 32, 1)'); // Cor de baixo (abaixo da meta)
          gradient.addColorStop(1, 'rgba(215, 25, 32, 1)');
          
          return gradient;
        },
        pointBackgroundColor: (ctx) => {
          // Lógica para mudar a cor dos pontos conforme o patamar alcançado
          if (currentMonthGoal <= 0) return 'rgba(215, 25, 32, 1)';
          if (ctx.raw >= 6) return '#0284c7'; // Diamante (145%)
          if (ctx.raw >= 5) return '#d97706'; // Ouro (130%)
          if (ctx.raw >= 4) return '#64748b'; // Prata (115%)
          if (ctx.raw >= 3) return '#2563EB'; // Meta (100%)
          return 'rgba(215, 25, 32, 1)'; // Abaixo da meta
        }
      }
    ];

    if (currentMonthGoal > 0) {
      datasets.push(
        {
          label: 'Meta',
          data: labels.map(() => 3),
          borderColor: 'rgba(37, 99, 235, 0.8)', // Linha da meta em azul
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 0,
          borderDash: [5, 5],
          fill: false,
          tension: 0
        },
        {
          label: 'Prata',
          data: labels.map(() => 4),
          borderColor: 'rgba(100, 116, 139, 0.7)', // Linha prata
          backgroundColor: 'transparent',
          borderWidth: 1.5,
          pointRadius: 0,
          borderDash: [4, 4],
          fill: false,
          tension: 0
        },
        {
          label: 'Ouro',
          data: labels.map(() => 5),
          borderColor: 'rgba(217, 119, 6, 0.7)', // Linha ouro
          backgroundColor: 'transparent',
          borderWidth: 1.5,
          pointRadius: 0,
          borderDash: [4, 4],
          fill: false,
          tension: 0
        },
        {
          label: 'Diamante',
          data: labels.map(() => 6),
          borderColor: 'rgba(2, 132, 199, 0.7)', // Linha diamante
          backgroundColor: 'transparent',
          borderWidth: 1.5,
          pointRadius: 0,
          borderDash: [4, 4],
          fill: false,
          tension: 0
        }
      );
    } else {
      datasets.push({
        label: 'Meta',
        data: historicalData.map(d => d.metaFaturamento || 0),
        borderColor: 'rgba(37, 99, 235, 0.8)',
        backgroundColor: 'transparent',
        borderWidth: 2,
        pointRadius: 0,
        borderDash: [5, 5],
        fill: false,
        tension: 0
      });
    }

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    yAxisOptions.grid = {
      color: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.06)"
    };
    const xAxisOptions = {
      ticks: {
        color: isDark ? "#cbd5e1" : "#64748b"
      },
      grid: {
        color: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.04)"
      }
    };

    historyChartInstance = new Chart(canvas, {
      type: 'line',
      data: {
        labels: labels,
        datasets: datasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: xAxisOptions,
          y: yAxisOptions
        },
        plugins: {
          legend: {
            display: false
          },
          tooltip: {
            backgroundColor: isDark ? "#1e293b" : "#ffffff",
            titleColor: isDark ? "#f8fafc" : "#0f172a",
            bodyColor: isDark ? "#cbd5e1" : "#334155",
            borderColor: isDark ? "#334155" : "#e2e8f0",
            borderWidth: 1,
            callbacks: {
              label: function(context) {
                if (context.datasetIndex !== 0) return null; // Oculta tooltip para as linhas de referência

                const dataPoint = historicalData[context.dataIndex];
                if (!dataPoint) return '';

                const faturamento = dataPoint.faturamento || 0;
                // Usa a meta do mês atual para o cálculo da porcentagem
                const percent = currentMonthGoal > 0 ? (faturamento / currentMonthGoal) * 100 : 0;

                return `Faturamento: ${formatCurrency(faturamento)} (${percent.toFixed(1)}% da meta)`;
              },
              labelPointStyle: function(context) {
                // Oculta o ícone do ponto da legenda para as linhas de referência
                return context.datasetIndex !== 0 ? { pointStyle: false } : undefined;
              }
            }
          }
        }
      }
    });

  } catch (error) {
    console.error(`Erro ao buscar histórico para ${storeId}:`, error);
    faturamentoAcumuladoEl.textContent = "Erro";
    faturamentoMedioEl.textContent = "Erro";
  }
}
