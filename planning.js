// =====================================================================
// ================== 🗓️ PLANNING & ABSENCES (Pro, 31/12) ==================
// =====================================================================
// • Planning de la semaine : un créneau par employé et par jour (☀️ Matin, 🌙 Soir, 🕘 Journée, 💤 Repos).
// • Absences : non justifiée, maladie / justifiée, congé / permission, retard. Chacune « payée » ou « non payée ».
// • Fiche de paie (Documents & paie) : TOUTES les absences du mois sont listées sur la fiche, même payées ;
//   les jours NON payés remplissent tout seuls « Jours d'absence non payés » (modifiable).
// Employés = ceux de « 📄 Documents & paie ». Enregistrement dans Google Sheets, onglet « RH_Documents »
// (types « planning », « planning-reglages », « absence ») avec les actions RH déjà installées :
// rien à changer dans Code.gs ni dans app.js / rh.js. Fichier chargé après rh.js.

const PL_JOURS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const PL_CRENEAUX_DEFAUT = {
  M: { ico: "☀️", lib: "Matin", h: "9h – 15h" },
  S: { ico: "🌙", lib: "Soir", h: "15h – 21h" },
  J: { ico: "🕘", lib: "Journée", h: "9h – 21h" },
  R: { ico: "💤", lib: "Repos", h: "" }
};
const PL_ABS = {
  NJ: { ico: "❌", lib: "Absence non justifiée", paye: false },
  MAL: { ico: "🤒", lib: "Maladie / justifiée", paye: true },
  CONGE: { ico: "🏖️", lib: "Congé / permission", paye: true },
  RET: { ico: "⏰", lib: "Retard", paye: true }
};
const PL_TYPES_CACHES = ["planning", "planning-reglages", "absence"];

const pl = { lundi: "", moisAbs: "", timer: null, statut: "", absType: "NJ", copie: null };

// ---------- dates ----------
const plYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plDate = (ymd) => new Date(String(ymd).slice(0, 10) + "T12:00:00");
const plAjout = (ymd, n) => { const d = plDate(ymd); d.setDate(d.getDate() + n); return plYmd(d); };
function plLundiDe(ymd) { const d = plDate(ymd); const j = (d.getDay() + 6) % 7; d.setDate(d.getDate() - j); return plYmd(d); }
const plSemaine = (lundi) => PL_JOURS.map((_, i) => plAjout(lundi, i));
const plCourt = (ymd) => plDate(ymd).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const plLong = (ymd) => plDate(ymd).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const plAuj = () => (typeof todayLocalStr === "function" ? todayLocalStr() : plYmd(new Date()));
function plJoursEntre(du, au) { const L = []; let d = du; let n = 0; while (d <= au && n++ < 370) { L.push(d); d = plAjout(d, 1); } return L; }

// ---------- données (dans rh.documents) ----------
const plEsc = (v) => (typeof rhEsc === "function" ? rhEsc(v) : String(v ?? ""));
const plActifs = () => (rh.employes || []).filter((e) => e.actif !== false);
const plDocPlanning = (lundi) => (rh.documents || []).find((d) => d.id === "PLAN-" + lundi);
const plGrille = (lundi) => JSON.parse(JSON.stringify((plDocPlanning(lundi) || {}).data?.grille || {}));
function plCreneaux() {
  const d = (rh.documents || []).find((x) => x.id === "PLAN-CRENEAUX");
  const c = JSON.parse(JSON.stringify(PL_CRENEAUX_DEFAUT));
  const h = (d && d.data && d.data.heures) || {};
  Object.keys(c).forEach((k) => { if (h[k] !== undefined) c[k].h = h[k]; });
  return c;
}
const plAbsences = () => (rh.documents || []).filter((d) => d.type === "absence");
function plAbsencesDuJour(empId, ymd) {
  return plAbsences().filter((a) => String(a.employeId) === String(empId) && a.data && a.data.du <= ymd && (a.data.au || a.data.du) >= ymd);
}
// créneau prévu pour un employé un jour donné (planning de la semaine de ce jour)
function plCreneauDe(empId, ymd) {
  const g = (plDocPlanning(plLundiDe(ymd)) || {}).data?.grille || {};
  return (g[empId] || {})[ymd] || "";
}
// absences du mois (rattachées au mois de leur 1er jour)
function plAbsencesMois(empId, mois) {
  return plAbsences().filter((a) => String(a.employeId) === String(empId) && a.data && String(a.data.du).slice(0, 7) === mois)
    .sort((a, b) => String(a.data.du).localeCompare(String(b.data.du)));
}
function plResumeAbs(L) {
  const r = { NJ: 0, MAL: 0, CONGE: 0, RET: 0, retMin: 0, nonPayes: 0 };
  L.forEach((a) => {
    const d = a.data || {};
    if (d.type === "RET") { r.RET++; r.retMin += Number(d.minutes) || 0; return; }
    r[d.type] = (r[d.type] || 0) + (Number(d.jours) || 0);
    if (!d.paye) r.nonPayes += Number(d.jours) || 0;
  });
  return r;
}
const plDureeAbs = (d) => (d.type === "RET" ? `${Number(d.minutes) || 0} min` : `${Number(d.jours) || 0} jour(s)`);
const plDatesAbs = (d) => (d.type === "RET" || !d.au || d.au === d.du ? plCourt(d.du) : `du ${plCourt(d.du)} au ${plCourt(d.au)}`);

// ---------- enregistrement ----------
async function plEnregistrerDoc(doc) {
  const r = await rhApi("rh_doc", { doc });
  const i = rh.documents.findIndex((x) => x.id === r.doc.id);
  if (i >= 0) rh.documents[i] = r.doc; else rh.documents.push(r.doc);
  rhEcrireLocal();
  return r.doc;
}
function plStatut(t) { pl.statut = t; const el = document.getElementById("pl-statut"); if (el) el.innerHTML = t; }

// =====================================================================
// Onglet Pro → 🗓️ Planning
// =====================================================================
async function plOuvrir() {
  if (!pl.lundi) pl.lundi = plLundiDe(plAuj());
  if (!pl.moisAbs) pl.moisAbs = plAuj().slice(0, 7);
  if (!(rh.employes || []).length && typeof rhLireLocal === "function") rhLireLocal();
  plRendre();
  if (!rh.charge) {
    plStatut("⏳ Chargement…");
    await rhCharger();
    plStatut(rh.serveur === "ok" ? `<span class="text-pos">☁️ À jour (Google Sheets)</span>`
      : rh.serveur === "absent" ? `<span class="text-neg">⚠️ Le script Google n'a pas les documents RH.</span>`
      : `<span class="text-neg">⚠️ Google Sheets ne répond pas : affichage des dernières données de cet appareil.</span>`);
    plRendre();
  }
}

function plRendre() {
  const box = document.getElementById("planning-content");
  if (!box || box.classList.contains("hidden")) return;
  const emps = plActifs();
  if (!emps.length) {
    box.innerHTML = `<p id="pl-statut" class="help-text">${pl.statut}</p><div class="task-empty">Aucun employé. Ajoute d'abord ton équipe dans <strong>Pro → 📄 Documents & paie</strong>.</div>
      <button class="secondary-btn" onclick="showView('rh')">📄 Aller à Documents & paie</button>`;
    return;
  }
  box.innerHTML = `<p id="pl-statut" class="help-text" style="margin-top:0;">${pl.statut}</p>
    <div class="pl-bloc"><h3 style="margin-top:0;">🗓️ Planning de la semaine</h3><div id="pl-semaine"></div></div>
    <div class="pl-bloc"><h3 style="margin-top:0;">🚫 Absences & retards</h3><div id="pl-absences"></div></div>`;
  plRendreSemaine();
  plRendreAbsences();
}

function plRendreSemaine() {
  const box = document.getElementById("pl-semaine");
  if (!box) return;
  const C = plCreneaux();
  const jours = plSemaine(pl.lundi);
  const g = plGrille(pl.lundi);
  const emps = plActifs();
  const auj = plAuj();
  const opt = (v) => `<option value="">—</option>` + Object.keys(C).map((k) => `<option value="${k}" ${v === k ? "selected" : ""}>${C[k].ico} ${C[k].lib}</option>`).join("");
  const ligne = (e) => {
    let nb = 0;
    const cases = jours.map((j) => {
      const v = (g[e.id] || {})[j] || "";
      if (v && v !== "R") nb++;
      const abs = plAbsencesDuJour(e.id, j);
      return `<td class="${j === auj ? "pl-auj" : ""} pl-c-${v || "vide"}">
        <select class="pl-sel" data-emp="${plEsc(e.id)}" data-jour="${j}" onchange="plChanger(this)">${opt(v)}</select>
        ${abs.map((a) => `<div class="pl-badge" title="${plEsc(a.data.note || "")}">${PL_ABS[a.data.type]?.ico || "🚫"} ${plEsc(a.data.type === "RET" ? (a.data.minutes || 0) + " min" : PL_ABS[a.data.type]?.lib.split(" ")[0] || "Absent")}</div>`).join("")}
      </td>`;
    }).join("");
    return `<tr><th class="pl-nom">${plEsc(e.nom)}<small>${plEsc(e.poste || "")}</small></th>${cases}<td class="pl-nb">${nb}</td></tr>`;
  };
  const couverture = jours.map((j) => {
    const n = { M: 0, S: 0, J: 0 };
    emps.forEach((e) => { const v = (g[e.id] || {})[j]; if (n[v] !== undefined && !plAbsencesDuJour(e.id, j).some((a) => a.data.type !== "RET")) n[v]++; });
    const matin = n.M + n.J, soir = n.S + n.J;
    return `<td class="${j === auj ? "pl-auj" : ""}"><span class="${matin ? "" : "text-neg"}">☀️${matin}</span> <span class="${soir ? "" : "text-neg"}">🌙${soir}</span></td>`;
  }).join("");
  box.innerHTML = `
    <div class="pl-nav">
      <button class="secondary-btn small-btn" onclick="plSemaineVers(-7)">◀</button>
      <strong>Semaine du ${plCourt(jours[0])} au ${plCourt(jours[6])} ${plDate(jours[6]).getFullYear()}</strong>
      <button class="secondary-btn small-btn" onclick="plSemaineVers(7)">▶</button>
      ${pl.lundi !== plLundiDe(auj) ? `<button class="secondary-btn small-btn" onclick="pl.lundi=plLundiDe(plAuj());plRendreSemaine()">Cette semaine</button>` : ""}
    </div>
    <div class="table-wrapper"><table class="pl-table">
      <thead><tr><th>Employé</th>${jours.map((j, i) => `<th class="${j === auj ? "pl-auj" : ""}">${PL_JOURS[i]}<small>${plCourt(j)}</small></th>`).join("")}<th title="Jours travaillés">Jours</th></tr></thead>
      <tbody>${emps.map(ligne).join("")}
        <tr class="pl-couv"><th>Présents <small>(sans les absents)</small></th>${couverture}<td></td></tr></tbody>
    </table></div>
    <p class="help-text">${Object.keys(C).filter((k) => C[k].h).map((k) => `${C[k].ico} ${C[k].lib} : ${plEsc(C[k].h)}`).join(" • ")} — chaque changement est enregistré tout seul.</p>
    <div class="cash-actions">
      <button class="secondary-btn" onclick="plCopierSemainePrecedente()">📋 Reprendre la semaine précédente</button>
      <button class="secondary-btn" onclick="plImprimer()">🖨️ Imprimer</button>
      <button class="secondary-btn" onclick="plCopierWhatsapp()">💬 Copier pour WhatsApp</button>
      <button class="secondary-btn" onclick="plVider()">🧹 Vider la semaine</button>
    </div>
    <details class="pl-details"><summary>⚙️ Horaires des créneaux</summary>
      <div class="form-grid">${["M", "S", "J"].map((k) => `<label>${C[k].ico} ${C[k].lib}<input id="pl-h-${k}" value="${plEsc(C[k].h)}" placeholder="Ex : 9h – 15h" /></label>`).join("")}</div>
      <button class="primary-btn" onclick="plSauverHoraires()">💾 Enregistrer les horaires</button>
    </details>`;
}

function plSemaineVers(n) { plFlush(); pl.lundi = plAjout(pl.lundi, n); plRendreSemaine(); }

// changement d'une case : gardé tout de suite sur l'appareil, envoyé à Google Sheets 1,5 s après
function plChanger(sel) {
  const lundi = pl.lundi;
  const doc = plDocPlanning(lundi) || { id: "PLAN-" + lundi, type: "planning", date: lundi + "T12:00:00", employeId: "equipe", employeNom: "Équipe", montant: 0, data: { lundi, grille: {} } };
  if (!rh.documents.includes(doc)) rh.documents.push(doc);
  doc.data = doc.data || { lundi, grille: {} };
  doc.data.grille = doc.data.grille || {};
  const g = doc.data.grille;
  g[sel.dataset.emp] = g[sel.dataset.emp] || {};
  if (sel.value) g[sel.dataset.emp][sel.dataset.jour] = sel.value; else delete g[sel.dataset.emp][sel.dataset.jour];
  rhEcrireLocal();
  sel.parentElement.className = sel.parentElement.className.replace(/pl-c-\S+/, "") + " pl-c-" + (sel.value || "vide");
  plProgrammer(lundi);
}
function plProgrammer(lundi) {
  clearTimeout(pl.timer);
  pl.aEnvoyer = lundi;
  plStatut("✏️ Modifications en cours…");
  pl.timer = setTimeout(plFlush, 1500);
}
async function plFlush() {
  clearTimeout(pl.timer);
  const lundi = pl.aEnvoyer;
  pl.aEnvoyer = null;
  if (!lundi) return;
  const doc = plDocPlanning(lundi);
  if (!doc) return;
  plStatut("⏳ Enregistrement…");
  try {
    await plEnregistrerDoc({ ...doc, data: { lundi, grille: doc.data.grille }, date: lundi + "T12:00:00" });
    plStatut(`<span class="text-pos">✅ Planning enregistré dans Google Sheets</span>`);
    plRendreSemaine();
  } catch (e) {
    plStatut(`<span class="text-neg">⚠️ Pas enregistré dans Google Sheets (${plEsc(e.message)}). Gardé sur cet appareil : refais un changement plus tard.</span>`);
  }
}

async function plEcrireSemaine(grille, msg) {
  const lundi = pl.lundi;
  const ancien = plDocPlanning(lundi);
  const doc = { ...(ancien || {}), id: "PLAN-" + lundi, type: "planning", date: lundi + "T12:00:00", employeId: "equipe", employeNom: "Équipe", montant: 0, data: { lundi, grille } };
  plStatut("⏳ Enregistrement…");
  try { await plEnregistrerDoc(doc); plStatut(`<span class="text-pos">✅ ${msg}</span>`); }
  catch (e) { alert("⚠️ " + e.message); plStatut(`<span class="text-neg">⚠️ Pas enregistré.</span>`); }
  plRendreSemaine();
}
function plCopierSemainePrecedente() {
  const avant = plAjout(pl.lundi, -7);
  const src = plGrille(avant);
  if (!Object.keys(src).length) return alert("La semaine précédente est vide.");
  const actuelle = plGrille(pl.lundi);
  if (Object.values(actuelle).some((x) => Object.keys(x).length) && !confirm("Remplacer le planning de cette semaine par celui de la semaine précédente ?")) return;
  const g = {};
  Object.keys(src).forEach((emp) => {
    g[emp] = {};
    Object.keys(src[emp]).forEach((j) => { g[emp][plAjout(j, 7)] = src[emp][j]; });
  });
  plEcrireSemaine(g, "Semaine précédente reprise et enregistrée");
}
function plVider() {
  if (!confirm("Vider tout le planning de cette semaine ?")) return;
  plEcrireSemaine({}, "Semaine vidée");
}
async function plSauverHoraires() {
  const heures = {};
  ["M", "S", "J"].forEach((k) => { heures[k] = (document.getElementById("pl-h-" + k)?.value || "").trim(); });
  try {
    await plEnregistrerDoc({ id: "PLAN-CRENEAUX", type: "planning-reglages", date: new Date().toISOString(), employeId: "equipe", employeNom: "Équipe", montant: 0, data: { heures } });
    plRendreSemaine();
    alert("✅ Horaires enregistrés.");
  } catch (e) { alert("⚠️ " + e.message); }
}

// ---------- partage ----------
function plTexteJour(j, g, C) {
  const par = { M: [], S: [], J: [], R: [] };
  const absents = [];
  plActifs().forEach((e) => {
    const abs = plAbsencesDuJour(e.id, j).filter((a) => a.data.type !== "RET");
    if (abs.length) { absents.push(`${e.nom} (${PL_ABS[abs[0].data.type]?.lib || "absent"})`); return; }
    const v = (g[e.id] || {})[j];
    if (par[v]) par[v].push(e.nom);
  });
  return { par, absents };
}
function plCopierWhatsapp() {
  const C = plCreneaux(), g = plGrille(pl.lundi), jours = plSemaine(pl.lundi);
  const L = [`🗓️ *Planning ${(rh.reglages && rh.reglages.nom) || "BSK"}* – semaine du ${plCourt(jours[0])} au ${plCourt(jours[6])}`, ""];
  jours.forEach((j) => {
    const { par, absents } = plTexteJour(j, g, C);
    const morceaux = ["M", "J", "S"].filter((k) => par[k].length).map((k) => `${C[k].ico} ${par[k].join(", ")}${C[k].h ? ` (${C[k].h})` : ""}`);
    L.push(`*${plLong(j).replace(/^./, (c) => c.toUpperCase())}*`);
    L.push(morceaux.length ? morceaux.join("\n") : "—");
    if (par.R.length) L.push(`💤 Repos : ${par.R.join(", ")}`);
    if (absents.length) L.push(`🚫 Absent : ${absents.join(", ")}`);
    L.push("");
  });
  const texte = L.join("\n").trim();
  const ok = () => alert("✅ Planning copié : colle-le dans le groupe WhatsApp de l'équipe.");
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texte).then(ok).catch(() => prompt("Copie ce texte :", texte));
  else prompt("Copie ce texte :", texte);
}
function plImprimer() {
  const C = plCreneaux(), g = plGrille(pl.lundi), jours = plSemaine(pl.lundi);
  const nom = (rh.reglages && rh.reglages.nom) || "BSK";
  const lignes = plActifs().map((e) => `<tr><th>${plEsc(e.nom)}</th>${jours.map((j) => {
    const abs = plAbsencesDuJour(e.id, j).filter((a) => a.data.type !== "RET");
    if (abs.length) return `<td class="abs">${PL_ABS[abs[0].data.type]?.ico || ""} ${plEsc(PL_ABS[abs[0].data.type]?.lib || "Absent")}</td>`;
    const v = (g[e.id] || {})[j];
    return v ? `<td class="c-${v}">${C[v].ico} ${C[v].lib}${C[v].h ? `<br><small>${plEsc(C[v].h)}</small>` : ""}</td>` : "<td></td>";
  }).join("")}</tr>`).join("");
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Planning ${plEsc(nom)}</title><style>
    @page { size: A4 landscape; margin: 12mm; } body { font-family: Arial, sans-serif; margin: 16px; }
    h1 { font-size: 20px; margin: 0 0 12px; } table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #999; padding: 8px 6px; text-align: center; font-size: 13px; } thead th { background: #f3f4f6; }
    tbody th { text-align: left; } .c-M { background: #fef9c3; } .c-S { background: #e0e7ff; } .c-J { background: #dcfce7; } .c-R { color: #888; } .abs { background: #fee2e2; }
    .actions { text-align: center; margin: 10px; } @media print { .actions { display: none; } }
  </style></head><body><div class="actions"><button onclick="window.print()">🖨️ Imprimer</button></div>
  <h1>🗓️ Planning ${plEsc(nom)} – semaine du ${plCourt(jours[0])} au ${plCourt(jours[6])} ${plDate(jours[6]).getFullYear()}</h1>
  <table><thead><tr><th>Employé</th>${jours.map((j, i) => `<th>${PL_JOURS[i]} ${plCourt(j)}</th>`).join("")}</tr></thead><tbody>${lignes}</tbody></table></body></html>`;
  const w = window.open("", "_blank");
  if (w) { w.document.write(html); w.document.close(); } else alert("Autorise les fenêtres (pop-up) pour imprimer.");
}

// =====================================================================
// Absences
// =====================================================================
function plRendreAbsences() {
  const box = document.getElementById("pl-absences");
  if (!box) return;
  const emps = plActifs();
  const auj = plAuj();
  const t = pl.absType;
  const ret = t === "RET";
  const tous = rh.employes || [];
  const duMois = plAbsences().filter((a) => a.data && String(a.data.du).slice(0, 7) === pl.moisAbs)
    .sort((a, b) => String(b.data.du).localeCompare(String(a.data.du)));
  const resume = emps.map((e) => ({ e, r: plResumeAbs(plAbsencesMois(e.id, pl.moisAbs)) }));
  box.innerHTML = `
    <div class="form-grid">
      <label>Employé<select id="pl-a-emp" onchange="plAbsJours()">${emps.map((e) => `<option value="${plEsc(e.id)}">${plEsc(e.nom)}</option>`).join("")}</select></label>
      <label>Type<select id="pl-a-type" onchange="pl.absType=this.value;plRendreAbsences()">${Object.keys(PL_ABS).map((k) => `<option value="${k}" ${k === t ? "selected" : ""}>${PL_ABS[k].ico} ${PL_ABS[k].lib}</option>`).join("")}</select></label>
      <label>${ret ? "Date" : "Du"}<input type="date" id="pl-a-du" value="${auj}" onchange="const a=document.getElementById('pl-a-au');if(a)a.value=this.value;plAbsJours()" /></label>
      ${ret ? `<label>Retard (minutes)<input type="number" id="pl-a-min" min="1" value="15" inputmode="numeric" /></label>`
        : `<label>Au (inclus)<input type="date" id="pl-a-au" value="${auj}" onchange="plAbsJours()" /></label>
           <label>Nombre de jours<input type="number" id="pl-a-jours" min="0" step="0.5" value="1" inputmode="decimal" /></label>`}
      <label>Note (facultatif)<input id="pl-a-note" placeholder="${ret ? "Ex : transport" : "Ex : certificat médical"}" /></label>
    </div>
    ${ret ? "" : `<label class="pl-paye"><input type="checkbox" id="pl-a-paye" ${PL_ABS[t].paye ? "checked" : ""}> Absence payée (pas de retenue sur le salaire)</label>`}
    <p class="help-text" style="margin:2px 0 6px;">Toutes les absences et retards apparaîtront sur la fiche de paie du mois, payés ou non. Seuls les jours d'absence <strong>non payés</strong> sont retenus sur le salaire (les retards sont seulement notés ; pour une retenue, utilise « Autre retenue » sur la fiche).${ret ? "" : " Les jours de 💤 Repos du planning ne sont pas comptés."}</p>
    <button class="primary-btn" onclick="plAjouterAbsence()">➕ Noter ${ret ? "le retard" : "l'absence"}</button>

    <div class="pl-nav" style="margin-top:16px;">
      <strong>Mois :</strong> <input type="month" value="${pl.moisAbs}" onchange="pl.moisAbs=this.value;plRendreAbsences()" />
    </div>
    <div class="table-wrapper"><table>
      <thead><tr><th>Employé</th><th>❌ Non justifiées</th><th>🤒 Maladie</th><th>🏖️ Congés</th><th>⏰ Retards</th><th>Jours non payés</th></tr></thead>
      <tbody>${resume.map(({ e, r }) => `<tr><td data-label="Employé"><strong>${plEsc(e.nom)}</strong></td>
        <td data-label="Non justifiées">${r.NJ || "—"}</td><td data-label="Maladie">${r.MAL || "—"}</td><td data-label="Congés">${r.CONGE || "—"}</td>
        <td data-label="Retards">${r.RET ? `${r.RET} (${r.retMin} min)` : "—"}</td>
        <td data-label="Non payés" class="${r.nonPayes ? "text-neg" : ""}"><strong>${r.nonPayes || "—"}</strong></td></tr>`).join("")}</tbody>
    </table></div>
    <h4 style="margin:12px 0 6px;">Détail du mois</h4>
    ${duMois.length ? `<div class="table-wrapper"><table><thead><tr><th>Employé</th><th>Type</th><th>Dates</th><th>Durée</th><th>Payée</th><th>Note</th><th></th></tr></thead><tbody>
      ${duMois.map((a) => { const d = a.data; const e = tous.find((x) => String(x.id) === String(a.employeId)); return `<tr>
        <td data-label="Employé">${plEsc(e ? e.nom : a.employeNom)}</td>
        <td data-label="Type">${PL_ABS[d.type]?.ico || ""} ${plEsc(PL_ABS[d.type]?.lib || d.type)}</td>
        <td data-label="Dates">${plEsc(plDatesAbs(d))}</td>
        <td data-label="Durée">${plEsc(plDureeAbs(d))}</td>
        <td data-label="Payée">${d.type === "RET" ? "—" : d.paye ? "✅ payée" : `<span class="text-neg">❌ non payée</span>`}</td>
        <td data-label="Note">${plEsc(d.note || "")}</td>
        <td><button class="small-btn del-row" onclick="plSupprimerAbsence('${plEsc(a.id)}')">🗑️</button></td></tr>`; }).join("")}
    </tbody></table></div>` : `<div class="task-empty">Aucune absence ni retard ce mois-ci.</div>`}`;
  plAbsJours();
}

// nombre de jours proposé = jours de la période, sans les jours de 💤 Repos du planning
function plAbsJours() {
  const du = document.getElementById("pl-a-du")?.value, auEl = document.getElementById("pl-a-au"), jEl = document.getElementById("pl-a-jours");
  if (!auEl || !jEl || !du) return;
  if (!auEl.value || auEl.value < du) auEl.value = du;
  const emp = document.getElementById("pl-a-emp")?.value;
  jEl.value = plJoursEntre(du, auEl.value).filter((j) => plCreneauDe(emp, j) !== "R").length;
}

async function plAjouterAbsence() {
  const $ = (i) => document.getElementById(i);
  const e = rhEmp($("pl-a-emp")?.value);
  if (!e) return alert("Choisis un employé.");
  const type = $("pl-a-type").value;
  const du = $("pl-a-du").value;
  if (!du) return alert("Indique la date.");
  const data = { type, du, au: du, jours: 0, minutes: 0, paye: type === "RET" ? true : $("pl-a-paye").checked, note: $("pl-a-note").value.trim() };
  if (type === "RET") {
    data.minutes = Math.round(Number($("pl-a-min").value) || 0);
    if (!(data.minutes > 0)) return alert("Indique les minutes de retard.");
  } else {
    data.au = $("pl-a-au").value || du;
    if (data.au < du) return alert("La date de fin est avant la date de début.");
    data.jours = Math.max(0, Number($("pl-a-jours").value) || 0);
    if (!data.jours) return alert("Indique le nombre de jours.");
    if (plAbsences().some((a) => String(a.employeId) === String(e.id) && a.data.type !== "RET" && a.data.du <= data.au && (a.data.au || a.data.du) >= du) &&
      !confirm(`${e.nom} a déjà une absence notée sur ces dates. La noter quand même ?`)) return;
  }
  const doc = { id: "ABS-" + Date.now(), type: "absence", date: du + "T12:00:00", employeId: e.id, employeNom: e.nom, montant: 0, data };
  try {
    await plEnregistrerDoc(doc);
    pl.moisAbs = du.slice(0, 7);
    plRendre();
    alert(`✅ ${PL_ABS[type].lib} ${type === "RET" ? "noté" : "notée"} pour ${e.nom} : ${plDatesAbs(data)}, ${plDureeAbs(data)}, ${type === "RET" ? "noté sur la fiche de paie" : data.paye ? "payée" : "non payée"}.`);
  } catch (err) { alert("⚠️ " + err.message); }
}

async function plSupprimerAbsence(id) {
  const a = rh.documents.find((x) => x.id === id);
  if (!a) return;
  const d = a.data || {};
  if (!(await requireDeletePassword(`Supprimer « ${plEsc(PL_ABS[d.type]?.lib || "absence")} » de ${plEsc(a.employeNom)} (${plEsc(plDatesAbs(d))}) ?<br><small>Une fiche de paie déjà faite n'est pas modifiée.</small>`))) return;
  try { await rhApi("rh_supprimer_doc", { id }); rh.documents = rh.documents.filter((x) => x.id !== id); rhEcrireLocal(); plRendre(); }
  catch (err) { alert("⚠️ " + err.message); }
}

// =====================================================================
// Fiche de paie : absences du mois (toutes, payées ou non)
// =====================================================================
function plPaieAbsMaj() {
  const box = document.getElementById("pl-paie-abs");
  const e = rhEmp(rh.employeId);
  const mois = document.getElementById("rh-p-mois")?.value;
  if (!box || !e || !mois) return;
  const L = plAbsencesMois(e.id, mois);
  const r = plResumeAbs(L);
  box.innerHTML = L.length
    ? `<strong>🚫 Absences & retards de ${plEsc(rhMois(mois))}</strong> <small>(tous imprimés sur la fiche)</small>
      <ul>${L.map((a) => `<li>${PL_ABS[a.data.type]?.ico || ""} ${plEsc(PL_ABS[a.data.type]?.lib || "")} – ${plEsc(plDatesAbs(a.data))} – ${plEsc(plDureeAbs(a.data))} ${a.data.type === "RET" ? "" : a.data.paye ? "– payée" : "– <strong>non payée</strong>"}</li>`).join("")}</ul>
      <small>${r.nonPayes ? `→ ${r.nonPayes} jour(s) non payé(s) mis dans « Jours d'absence non payés » (modifiable).` : "→ Aucune retenue : toutes les absences sont payées."}</small>`
    : `<small>🚫 Aucune absence ni retard noté pour ${plEsc(rhMois(mois))} (Pro → 🗓️ Planning).</small>`;
  const abs = document.getElementById("rh-p-abs");
  if (abs) { abs.value = r.nonPayes; if (typeof rhAbsMaj === "function") rhAbsMaj(); }
}
function plTableAbsFiche(L) {
  if (!Array.isArray(L)) return "";
  if (!L.length) return `<p style="font-size:12px;margin:6px 0;">Absences et retards du mois : aucun.</p>`;
  return `<p style="margin:10px 0 2px;"><strong>Absences et retards du mois</strong></p>
    <table><thead><tr><th>Type</th><th>Dates</th><th>Durée</th><th>Payée</th><th>Note</th></tr></thead><tbody>
    ${L.map((d) => `<tr><td>${plEsc(PL_ABS[d.type]?.lib || d.type)}</td><td>${plEsc(plDatesAbs(d))}</td><td>${plEsc(plDureeAbs(d))}</td><td>${d.type === "RET" ? "—" : d.paye ? "Oui" : "Non (retenue)"}</td><td>${plEsc(d.note || "")}</td></tr>`).join("")}
    </tbody></table>`;
}

// ---------- branchements (sans toucher à app.js ni rh.js) ----------
(function plBrancher() {
  // onglet Pro
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "planning")) {
    const i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "rh");
    PRO_SOUS_ONGLETS.splice(i >= 0 ? i + 1 : PRO_SOUS_ONGLETS.length, 0, { view: "planning", label: "🗓️ Planning" });
  }
  // section (créée ici : rien à ajouter dans index.html à part le script)
  if (!document.getElementById("view-planning")) {
    const s = document.createElement("section");
    s.id = "view-planning";
    s.className = "view hidden";
    s.innerHTML = `<h2>Planning & absences 🗓️</h2>
      <div id="lock-planning" class="pro-lock hidden"><div style="font-size:34px;">🔒</div>
        <p class="help-text">Entre le code pour voir le planning de l'équipe.</p>
        <form onsubmit="unlockView(event, 'planning')"><input type="password" id="lock-planning-input" inputmode="numeric" maxlength="10" placeholder="Code" autocomplete="off" />
        <button type="submit" class="primary-btn">Déverrouiller</button></form>
        <p id="lock-planning-error" class="pro-error hidden">Code incorrect.</p></div>
      <div id="planning-content" class="hidden"></div>`;
    const apres = document.getElementById("view-rh") || document.querySelector("section.view:last-of-type");
    if (apres) apres.insertAdjacentElement("afterend", s); else (document.querySelector("main") || document.body).appendChild(s);
  }
  if (typeof showView === "function") {
    const avant = showView;
    window.showView = function (viewName) {
      if (viewName !== "planning") plFlush();
      avant.apply(this, arguments);
      if (viewName === "planning" && typeof applyViewLock === "function" && applyViewLock("planning")) { rh.charge = false; plOuvrir(); }
    };
  }
  if (typeof lockPro === "function") {
    const avantLock = lockPro;
    window.lockPro = function () { avantLock.apply(this, arguments); if (typeof applyViewLock === "function") applyViewLock("planning"); };
  }
  // Documents & paie : planning et absences ne sont pas des documents à imprimer
  if (typeof rhHistorique === "function") {
    const avantH = rhHistorique;
    window.rhHistorique = function () {
      const tous = rh.documents;
      rh.documents = tous.filter((d) => !PL_TYPES_CACHES.includes(d.type));
      try { return avantH.apply(this, arguments); } finally { rh.documents = tous; }
    };
  }
  // fiche de paie : absences du mois
  if (typeof rhRendreForm === "function") {
    const avantF = rhRendreForm;
    window.rhRendreForm = function () {
      const r = avantF.apply(this, arguments);
      if (rh.type === "paie") {
        const grille = document.querySelector("#rh-doc-form .form-grid");
        if (grille && !document.getElementById("pl-paie-abs")) {
          const d = document.createElement("div");
          d.id = "pl-paie-abs";
          d.className = "pl-paie-abs";
          grille.insertAdjacentElement("afterend", d);
        }
        plPaieAbsMaj();
      }
      return r;
    };
  }
  if (typeof rhPrimeMaj === "function") {
    const avantP = rhPrimeMaj;
    window.rhPrimeMaj = function () { const r = avantP.apply(this, arguments); if (document.getElementById("pl-paie-abs")) plPaieAbsMaj(); return r; };
  }
  if (typeof rhValeursPaie === "function") {
    const avantV = rhValeursPaie;
    window.rhValeursPaie = function () {
      const v = avantV.apply(this, arguments);
      const e = rhEmp(rh.employeId);
      v.absences = e && v.mois ? plAbsencesMois(e.id, v.mois).map((a) => ({ ...a.data })) : [];
      return v;
    };
  }
  if (typeof rhPage === "function") {
    const avantPage = rhPage;
    window.rhPage = function (titre, corps, doc) {
      if (doc && doc.type === "paie" && doc.data && Array.isArray(doc.data.absences) && typeof corps === "string") {
        const t = plTableAbsFiche(doc.data.absences);
        corps = corps.includes('<p class="lettres">') ? corps.replace('<p class="lettres">', t + '<p class="lettres">') : corps + t;
      }
      return avantPage.call(this, titre, corps, doc);
    };
  }
  window.addEventListener("beforeunload", () => { if (pl.aEnvoyer) plFlush(); });

  const st = document.createElement("style");
  st.textContent = `
    .pl-bloc { border: 1px solid #e5e7eb; border-radius: 14px; padding: 12px; margin-bottom: 14px; background: #fff; }
    .pl-nav { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
    .pl-table th, .pl-table td { text-align: center; padding: 6px 4px; vertical-align: top; }
    .pl-table th small { display: block; font-weight: 400; color: #6b7280; font-size: 11px; }
    .pl-table .pl-nom { text-align: left; white-space: nowrap; }
    .pl-sel { padding: 6px 4px; border-radius: 8px; border: 1px solid #d1d5db; font-size: 13px; max-width: 112px; background: #fff; }
    .pl-c-M .pl-sel { background: #fef9c3; } .pl-c-S .pl-sel { background: #e0e7ff; } .pl-c-J .pl-sel { background: #dcfce7; } .pl-c-R .pl-sel { color: #9ca3af; }
    .pl-auj { background: #fff7ed; }
    .pl-badge { margin-top: 3px; font-size: 11px; background: #fee2e2; color: #991b1b; border-radius: 6px; padding: 1px 4px; white-space: nowrap; }
    .pl-nb { font-weight: 700; } .pl-couv td, .pl-couv th { background: #f9fafb; font-size: 12px; }
    .pl-details { margin-top: 10px; } .pl-details summary { cursor: pointer; font-weight: 600; }
    .pl-paye { display: flex; gap: 6px; align-items: center; margin: 8px 0 2px; }
    .pl-paie-abs { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 8px 10px; margin: 8px 0; font-size: 14px; }
    .pl-paie-abs ul { margin: 4px 0; padding-left: 18px; }
  `;
  document.head.appendChild(st);
})();
