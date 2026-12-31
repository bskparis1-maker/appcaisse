// =====================================================================
// ================== 🗓️ PLANNING & ABSENCES (Pro, 31/12) ==================
// =====================================================================
// • Planning TYPE : une seule semaine, toujours la même. En colonnes les 7 jours, en lignes les 24 heures.
//   On ajoute des blocs d'heures (employé + jours + de… à…) : chaque employé a sa couleur, ses blocs s'affichent sur la grille.
// • Absences : non justifiée, maladie / justifiée, congé / permission, retard. Chacune « payée » ou « non payée ».
// • Fiche de paie (Documents & paie) : TOUTES les absences du mois sont listées sur la fiche, même payées ;
//   les jours NON payés remplissent tout seuls « Jours d'absence non payés » (modifiable).
// Employés = ceux de « 📄 Documents & paie ». Enregistrement dans Google Sheets, onglet « RH_Documents »
// (ligne « PLAN-TYPE » de type « planning », et types « absence ») avec les actions RH déjà installées :
// rien à changer dans Code.gs ni dans app.js / rh.js. Fichier chargé après rh.js.

const PL_JOURS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const PL_JOURS_LONGS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const PL_COULEURS = ["#e11d48", "#2563eb", "#16a34a", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#9333ea", "#ea580c"];
const PL_H = 30; // hauteur d'une heure (px) sur la grille
const PL_ABS = {
  NJ: { ico: "❌", lib: "Absence non justifiée", paye: false },
  MAL: { ico: "🤒", lib: "Maladie / justifiée", paye: true },
  CONGE: { ico: "🏖️", lib: "Congé / permission", paye: true },
  RET: { ico: "⏰", lib: "Retard", paye: true }
};
const PL_TYPES_CACHES = ["planning", "planning-reglages", "absence"];

const PL_CSS_GRILLE = `
  .pl-grille { font-family: inherit; }
  .pl-entete { display: grid; grid-template-columns: 44px repeat(7, 1fr); background: #f3f4f6; border-bottom: 1px solid #d1d5db; }
  .pl-entete div { text-align: center; font-weight: 700; font-size: 13px; padding: 6px 2px; }
  .pl-corps { display: grid; grid-template-columns: 44px repeat(7, 1fr); position: relative; }
  .pl-heures { position: relative; }
  .pl-heure { position: absolute; right: 4px; font-size: 11px; color: #6b7280; transform: translateY(-1px); }
  .pl-col { position: relative; border-left: 1px solid #e5e7eb; background-image: repeating-linear-gradient(to bottom, #e5e7eb 0, #e5e7eb 1px, transparent 1px, transparent ${PL_H}px); }
  .pl-evt { position: absolute; color: #fff; border-radius: 6px; padding: 2px 4px; font-size: 11.5px; line-height: 1.2; overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,.25); box-sizing: border-box; z-index: 2; }
  .pl-evt strong { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pl-evt span { display: block; opacity: .9; }
`;

const pl = { moisAbs: "", statut: "", absType: "NJ", edition: null, prerempli: null };

// ---------- dates ----------
const plYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plDate = (ymd) => new Date(String(ymd).slice(0, 10) + "T12:00:00");
const plAjout = (ymd, n) => { const d = plDate(ymd); d.setDate(d.getDate() + n); return plYmd(d); };
function plLundiDe(ymd) { const d = plDate(ymd); const j = (d.getDay() + 6) % 7; d.setDate(d.getDate() - j); return plYmd(d); }
const plJourSemaine = (ymd) => (plDate(ymd).getDay() + 6) % 7; // 0 = lundi
const plCourt = (ymd) => plDate(ymd).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const plAuj = () => (typeof todayLocalStr === "function" ? todayLocalStr() : plYmd(new Date()));
function plJoursEntre(du, au) { const L = []; let d = du; let n = 0; while (d <= au && n++ < 370) { L.push(d); d = plAjout(d, 1); } return L; }
// heures « 09:30 » <-> minutes
const plMin = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const plHeure = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const plH = (t) => { const m = plMin(t); return `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`; };
const plDuree = (b) => { const d = plMin(b.fin) - plMin(b.debut); return d > 0 ? d : d + 1440; }; // fin avant début = jusqu'au lendemain

// ---------- données (dans rh.documents) ----------
const plEsc = (v) => (typeof rhEsc === "function" ? rhEsc(v) : String(v ?? ""));
const plActifs = () => (rh.employes || []).filter((e) => e.actif !== false);
const plDocType = () => (rh.documents || []).find((d) => d.id === "PLAN-TYPE");
function plType() {
  const d = plDocType();
  const data = (d && d.data) || {};
  return { blocs: Array.isArray(data.blocs) ? data.blocs.map((b) => ({ ...b })) : [], couleurs: { ...(data.couleurs || {}) } };
}
function plCouleur(empId, T) {
  T = T || plType();
  if (T.couleurs[empId]) return T.couleurs[empId];
  const i = Math.max(0, (rh.employes || []).findIndex((e) => String(e.id) === String(empId)));
  return PL_COULEURS[i % PL_COULEURS.length];
}
const plNomEmp = (id) => { const e = (rh.employes || []).find((x) => String(x.id) === String(id)); return e ? e.nom : "?"; };
// morceaux affichés : un bloc qui finit après minuit continue le lendemain
function plMorceaux(T) {
  const L = [];
  T.blocs.forEach((b) => {
    if (!plActifs().some((e) => String(e.id) === String(b.emp))) return;
    const d = plMin(b.debut), f = plMin(b.fin);
    if (f > d) L.push({ b, jour: b.jour, de: d, a: f });
    else { L.push({ b, jour: b.jour, de: d, a: 1440 }); if (f > 0) L.push({ b, jour: (b.jour + 1) % 7, de: 0, a: f, suite: true }); }
  });
  return L;
}
// l'employé travaille-t-il ce jour-là d'après le planning type ? (sans planning pour lui : oui)
function plTravailleLe(empId, ymd) {
  const T = plType();
  const siens = T.blocs.filter((b) => String(b.emp) === String(empId));
  if (!siens.length) return true;
  return siens.some((b) => b.jour === plJourSemaine(ymd));
}
const plAbsences = () => (rh.documents || []).filter((d) => d.type === "absence");
function plAbsencesDuJour(empId, ymd) {
  return plAbsences().filter((a) => String(a.employeId) === String(empId) && a.data && a.data.du <= ymd && (a.data.au || a.data.du) >= ymd);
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
async function plSauverType(T, msg) {
  const ancien = plDocType();
  const doc = { ...(ancien || {}), id: "PLAN-TYPE", type: "planning", date: new Date().toISOString(), employeId: "equipe", employeNom: "Équipe", montant: 0, data: { blocs: T.blocs, couleurs: T.couleurs } };
  // affiché tout de suite, même si Google Sheets est lent
  if (ancien) ancien.data = doc.data; else rh.documents.push({ ...doc });
  rhEcrireLocal();
  plRendreSemaine();
  plStatut("⏳ Enregistrement…");
  try { await plEnregistrerDoc(doc); plStatut(`<span class="text-pos">✅ ${msg || "Planning enregistré"} dans Google Sheets</span>`); }
  catch (e) { plStatut(`<span class="text-neg">⚠️ Pas enregistré dans Google Sheets (${plEsc(e.message)}). Gardé sur cet appareil : refais un changement plus tard.</span>`); }
}

// =====================================================================
// Onglet Pro → 🗓️ Planning
// =====================================================================
async function plOuvrir() {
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
  if (!plActifs().length) {
    box.innerHTML = `<p id="pl-statut" class="help-text">${pl.statut}</p><div class="task-empty">Aucun employé. Ajoute d'abord ton équipe dans <strong>Pro → 📄 Documents & paie</strong>.</div>
      <button class="secondary-btn" onclick="showView('rh')">📄 Aller à Documents & paie</button>`;
    return;
  }
  box.innerHTML = `<p id="pl-statut" class="help-text" style="margin-top:0;">${pl.statut}</p>
    <div class="pl-bloc"><h3 style="margin-top:0;">🗓️ Planning de la semaine <small class="help-text">(le même toutes les semaines)</small></h3><div id="pl-semaine"></div></div>
    <div class="pl-bloc"><h3 style="margin-top:0;">🚫 Absences & retards</h3><div id="pl-absences"></div></div>`;
  plRendreSemaine();
  plRendreAbsences();
  // la grille démarre vers 7 h
  const sc = document.getElementById("pl-scroll"); if (sc) sc.scrollTop = 7 * PL_H;
}

// grille : 7 colonnes (jours) × 24 lignes (heures) ; interactive = clics pour ajouter / modifier
function plGrilleHtml(T, interactive, h0 = 0, h1 = 24) {
  const lo = h0 * 60, hi = h1 * 60, n = h1 - h0;
  const M = plMorceaux(T).map((m) => ({ ...m, de: Math.max(m.de, lo), a: Math.min(m.a, hi) })).filter((m) => m.a > m.de);
  const colonnes = PL_JOURS.map((_, j) => {
    const L = M.filter((m) => m.jour === j).sort((a, b) => a.de - b.de || b.a - a.a);
    // blocs qui se chevauchent : côte à côte
    const groupes = []; let g = null;
    L.forEach((m) => { if (!g || m.de >= g.fin) { g = { fin: m.a, items: [] }; groupes.push(g); } g.fin = Math.max(g.fin, m.a); g.items.push(m); });
    groupes.forEach((gr) => {
      const voies = [];
      gr.items.forEach((m) => { let v = voies.findIndex((fin) => fin <= m.de); if (v < 0) { v = voies.length; voies.push(0); } voies[v] = m.a; m.voie = v; });
      gr.items.forEach((m) => (m.nbVoies = voies.length));
    });
    const blocs = L.map((m) => {
      const c = plCouleur(m.b.emp, T);
      const haut = (m.a - m.de) / 60 * PL_H;
      return `<div class="pl-evt" style="top:${(m.de - lo) / 60 * PL_H}px;height:${Math.max(haut, 14)}px;left:calc(${(m.voie / m.nbVoies) * 100}% + 1px);width:calc(${100 / m.nbVoies}% - 2px);background:${c};"
        ${interactive ? `onclick="event.stopPropagation();plModifierBloc('${plEsc(m.b.id)}')"` : ""} title="${plEsc(plNomEmp(m.b.emp))} ${plH(m.b.debut)}–${plH(m.b.fin)}">
        <strong>${plEsc(plNomEmp(m.b.emp))}</strong>${haut >= 28 ? `<span>${m.suite ? "↳ " : ""}${plH(m.b.debut)}–${plH(m.b.fin)}</span>` : ""}</div>`;
    }).join("");
    const cases = interactive ? Array.from({ length: n }, (_, i) => `<div class="pl-case" style="top:${i * PL_H}px;" onclick="plCliquerCase(${j},${h0 + i})"></div>`).join("") : "";
    return `<div class="pl-col" style="height:${n * PL_H}px;">${cases}${blocs}</div>`;
  }).join("");
  const heures = Array.from({ length: n }, (_, i) => `<div class="pl-heure" style="top:${i * PL_H}px;">${h0 + i}h</div>`).join("");
  return `<div class="pl-grille">
    <div class="pl-entete"><div></div>${PL_JOURS_LONGS.map((j) => `<div>${j}</div>`).join("")}</div>
    <div class="pl-corps" style="height:${n * PL_H}px;"><div class="pl-heures">${heures}</div>${colonnes}</div>
  </div>`;
}

function plOptionsHeures(sel, fin) {
  const L = [];
  for (let m = fin ? 30 : 0; m <= (fin ? 1440 : 1410); m += 30) L.push(m);
  return L.map((m) => `<option value="${plHeure(m)}" ${plHeure(m) === sel ? "selected" : ""}>${plH(plHeure(m))}</option>`).join("");
}

function plRendreSemaine() {
  const box = document.getElementById("pl-semaine");
  if (!box) return;
  const T = plType();
  const emps = plActifs();
  const ed = pl.edition ? T.blocs.find((b) => b.id === pl.edition) : null;
  const pre = ed || pl.prerempli || {};
  const empSel = pre.emp || (emps[0] && emps[0].id);
  const joursSel = ed ? [ed.jour] : pre.jours || [];
  // heures par employé (semaine)
  const heures = {};
  T.blocs.forEach((b) => { heures[b.emp] = (heures[b.emp] || 0) + plDuree(b); });
  // absents cette semaine
  const lundi = plLundiDe(plAuj());
  const semaine = PL_JOURS.map((_, i) => plAjout(lundi, i));
  const absents = plAbsences().filter((a) => a.data && a.data.type !== "RET" && a.data.du <= semaine[6] && (a.data.au || a.data.du) >= semaine[0]);
  box.innerHTML = `
    <div class="pl-legende">${emps.map((e) => `<label class="pl-pastille" title="Changer la couleur">
        <input type="color" value="${plCouleur(e.id, T)}" onchange="plChangerCouleur('${plEsc(e.id)}', this.value)" />
        <span style="background:${plCouleur(e.id, T)}"></span>${plEsc(e.nom)} <small>${heures[e.id] ? (Math.round(heures[e.id] / 6) / 10).toString().replace(".", ",") + " h / sem." : "pas d'heures"}</small></label>`).join("")}</div>
    ${absents.length ? `<div class="pl-absents">🚫 Cette semaine : ${absents.map((a) => `${plEsc(plNomEmp(a.employeId))} – ${PL_ABS[a.data.type]?.ico || ""} ${plEsc(plDatesAbs(a.data))}`).join(" • ")}</div>` : ""}

    <div class="pl-form ${ed ? "pl-form-edit" : ""}">
      <strong>${ed ? "✏️ Modifier ce bloc" : "➕ Ajouter des heures de travail"}</strong>
      <div class="pl-form-ligne">
        <label>Employé<select id="pl-b-emp">${emps.map((e) => `<option value="${plEsc(e.id)}" ${String(e.id) === String(empSel) ? "selected" : ""}>${plEsc(e.nom)}</option>`).join("")}</select></label>
        <label>De<select id="pl-b-de">${plOptionsHeures(pre.debut || "09:00", false)}</select></label>
        <label>À<select id="pl-b-a">${plOptionsHeures(pre.fin || "15:00", true)}</select></label>
      </div>
      <div class="pl-jours">${PL_JOURS.map((j, i) => `<label><input type="checkbox" class="pl-b-jour" value="${i}" ${joursSel.includes(i) ? "checked" : ""}> ${j}</label>`).join("")}
        ${ed ? "" : `<button type="button" class="secondary-btn small-btn" onclick="document.querySelectorAll('.pl-b-jour').forEach((c,i)=>c.checked=i<6)">Lun → Sam</button>`}</div>
      <div class="cash-actions" style="margin-top:6px;">
        <button class="primary-btn" style="margin-top:0;" onclick="plValiderBloc()">${ed ? "💾 Enregistrer" : "➕ Ajouter au planning"}</button>
        ${ed ? `<button class="danger-btn" style="margin-top:0;" onclick="plSupprimerBloc('${plEsc(ed.id)}')">🗑️ Retirer ce bloc</button>` : ""}
        ${ed || pl.prerempli ? `<button class="secondary-btn" style="margin-top:0;" onclick="pl.edition=null;pl.prerempli=null;plRendreSemaine()">Annuler</button>` : ""}
      </div>
      <small class="help-text">Astuce : clique sur une case vide de la grille pour choisir le jour et l'heure, ou sur un bloc pour le modifier. Une fin avant le début (ex. 20h → 2h) continue le lendemain.</small>
    </div>

    <div class="pl-scroll" id="pl-scroll">${plGrilleHtml(T, true)}</div>
    <div class="cash-actions">
      <button class="secondary-btn" onclick="plImprimer()">🖨️ Imprimer</button>
      <button class="secondary-btn" onclick="plCopierWhatsapp()">💬 Copier pour WhatsApp</button>
    </div>`;
}

function plCliquerCase(jour, h) {
  pl.edition = null;
  pl.prerempli = { emp: document.getElementById("pl-b-emp")?.value, jours: [jour], debut: plHeure(h * 60), fin: plHeure(Math.min(1440, h * 60 + 6 * 60)) };
  const sc = document.getElementById("pl-scroll")?.scrollTop;
  plRendreSemaine();
  const s2 = document.getElementById("pl-scroll"); if (s2 && sc !== undefined) s2.scrollTop = sc;
  document.querySelector(".pl-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function plModifierBloc(id) {
  pl.edition = id; pl.prerempli = null;
  const sc = document.getElementById("pl-scroll")?.scrollTop;
  plRendreSemaine();
  const s2 = document.getElementById("pl-scroll"); if (s2 && sc !== undefined) s2.scrollTop = sc;
  document.querySelector(".pl-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function plChevauche(a, b) {
  if (String(a.emp) !== String(b.emp)) return false;
  const seg = (x) => { const d = x.jour * 1440 + plMin(x.debut); return [d, d + plDuree(x)]; };
  const [a1, a2] = seg(a), [b1, b2] = seg(b);
  return [0, 10080, -10080].some((o) => a1 < b2 + o && b1 + o < a2);
}
function plValiderBloc() {
  const emp = document.getElementById("pl-b-emp").value;
  const debut = document.getElementById("pl-b-de").value, fin = document.getElementById("pl-b-a").value;
  const jours = [...document.querySelectorAll(".pl-b-jour:checked")].map((c) => Number(c.value));
  if (!emp) return alert("Choisis un employé.");
  if (!jours.length) return alert("Coche au moins un jour.");
  if (plMin(debut) === plMin(fin) % 1440) return alert("L'heure de fin doit être différente de l'heure de début.");
  const T = plType();
  let nouveaux;
  if (pl.edition) {
    const b = T.blocs.find((x) => x.id === pl.edition);
    if (!b) { pl.edition = null; return plRendreSemaine(); }
    T.blocs = T.blocs.filter((x) => x.id !== pl.edition);
    nouveaux = jours.map((j, i) => ({ id: i === 0 ? b.id : "B" + Date.now() + i, emp, jour: j, debut, fin: fin === "24:00" ? "24:00" : fin }));
  } else {
    nouveaux = jours.map((j, i) => ({ id: "B" + Date.now() + i, emp, jour: j, debut, fin }));
  }
  const conflits = nouveaux.filter((n) => T.blocs.some((b) => plChevauche(n, b)));
  if (conflits.length && !confirm(`${plNomEmp(emp)} a déjà des heures qui se chevauchent le ${conflits.map((c) => PL_JOURS_LONGS[c.jour].toLowerCase()).join(", ")}. Ajouter quand même ?`)) return;
  T.blocs.push(...nouveaux);
  const modif = !!pl.edition;
  pl.edition = null; pl.prerempli = null;
  plSauverType(T, modif ? "Bloc modifié" : `${nouveaux.length} bloc(s) ajouté(s)`);
}
function plSupprimerBloc(id) {
  const T = plType();
  const b = T.blocs.find((x) => x.id === id);
  if (!b || !confirm(`Retirer ${plNomEmp(b.emp)} le ${PL_JOURS_LONGS[b.jour].toLowerCase()} de ${plH(b.debut)} à ${plH(b.fin)} ?`)) return;
  T.blocs = T.blocs.filter((x) => x.id !== id);
  pl.edition = null;
  plSauverType(T, "Bloc retiré");
}
function plChangerCouleur(empId, c) {
  const T = plType();
  T.couleurs[empId] = c;
  plSauverType(T, "Couleur enregistrée");
}

// ---------- partage ----------
function plCopierWhatsapp() {
  const T = plType();
  const L = [`🗓️ *Planning ${(rh.reglages && rh.reglages.nom) || "BSK"}* (toutes les semaines)`, ""];
  PL_JOURS_LONGS.forEach((jour, j) => {
    const B = T.blocs.filter((b) => b.jour === j && plActifs().some((e) => String(e.id) === String(b.emp))).sort((a, b) => plMin(a.debut) - plMin(b.debut));
    L.push(`*${jour}*`);
    L.push(B.length ? B.map((b) => `• ${plNomEmp(b.emp)} : ${plH(b.debut)} – ${plH(b.fin)}`).join("\n") : "• fermé / personne");
    L.push("");
  });
  const texte = L.join("\n").trim();
  const ok = () => alert("✅ Planning copié : colle-le dans le groupe WhatsApp de l'équipe.");
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texte).then(ok).catch(() => prompt("Copie ce texte :", texte));
  else prompt("Copie ce texte :", texte);
}
function plImprimer() {
  const T = plType();
  const nom = (rh.reglages && rh.reglages.nom) || "BSK";
  // seulement les heures où quelqu'un travaille (au moins de 8 h à 20 h)
  const M = plMorceaux(T);
  const h0 = Math.min(8, ...M.map((m) => Math.floor(m.de / 60)));
  const h1 = Math.max(20, ...M.map((m) => Math.ceil(m.a / 60)));
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Planning ${plEsc(nom)}</title><style>
    @page { size: A4 landscape; margin: 10mm; } body { font-family: Arial, sans-serif; margin: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    h1 { font-size: 18px; margin: 0 0 8px; } .legende { margin-bottom: 8px; font-size: 13px; } .legende span { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin: 0 4px 0 12px; vertical-align: -1px; }
    .actions { text-align: center; margin: 8px; } @media print { .actions { display: none; } }
    ${PL_CSS_GRILLE}
  </style></head><body><div class="actions"><button onclick="window.print()">🖨️ Imprimer</button></div>
  <h1>🗓️ Planning ${plEsc(nom)} – toutes les semaines</h1>
  <div class="legende">${plActifs().map((e) => `<span style="background:${plCouleur(e.id, T)}"></span>${plEsc(e.nom)}`).join("")}</div>
  ${plGrilleHtml(T, false, h0, h1)}</body></html>`;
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
    <p class="help-text" style="margin:2px 0 6px;">Toutes les absences et retards apparaîtront sur la fiche de paie du mois, payés ou non. Seuls les jours d'absence <strong>non payés</strong> sont retenus sur le salaire (les retards sont seulement notés ; pour une retenue, utilise « Autre retenue » sur la fiche).${ret ? "" : " Les jours où l\'employé ne travaille pas (planning) ne sont pas comptés."}</p>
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
  jEl.value = plJoursEntre(du, auEl.value).filter((j) => plTravailleLe(emp, j)).length;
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
  st.textContent = PL_CSS_GRILLE + `
    .pl-bloc { border: 1px solid #e5e7eb; border-radius: 14px; padding: 12px; margin-bottom: 14px; background: #fff; }
    .pl-nav { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
    .pl-scroll { max-height: 560px; overflow: auto; border: 1px solid #e5e7eb; border-radius: 10px; margin: 8px 0; }
    .pl-scroll .pl-grille { min-width: 640px; }
    .pl-scroll .pl-entete { position: sticky; top: 0; z-index: 4; }
    .pl-case { position: absolute; left: 0; right: 0; height: ${PL_H}px; cursor: pointer; }
    .pl-case:hover { background: rgba(236, 72, 153, .08); }
    .pl-evt { cursor: pointer; }
    .pl-legende { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
    .pl-pastille { display: inline-flex !important; align-items: center; gap: 6px; border: 1px solid #e5e7eb; border-radius: 999px; padding: 4px 10px; font-size: 14px; cursor: pointer; position: relative; margin: 0 !important; }
    .pl-pastille span { width: 14px; height: 14px; border-radius: 4px; display: inline-block; }
    .pl-pastille small { color: #6b7280; }
    .pl-pastille input[type=color] { position: absolute; opacity: 0; width: 100%; height: 100%; left: 0; top: 0; cursor: pointer; }
    .pl-absents { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 6px 10px; font-size: 13px; margin-bottom: 8px; }
    .pl-form { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 12px; padding: 10px; }
    .pl-form-edit { background: #fff7ed; border-color: #fdba74; }
    .pl-form-ligne { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .pl-form-ligne label { display: flex; flex-direction: column; font-size: 13px; flex: 1 1 120px; }
    .pl-form-ligne select { padding: 8px; border-radius: 8px; border: 1px solid #d1d5db; font-size: 15px; }
    .pl-jours { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center; }
    .pl-jours label { display: inline-flex; gap: 4px; align-items: center; border: 1px solid #e5e7eb; border-radius: 8px; padding: 5px 8px; background: #fff; }
    .pl-paye { display: flex; gap: 6px; align-items: center; margin: 8px 0 2px; }
    .pl-paie-abs { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 8px 10px; margin: 8px 0; font-size: 14px; }
    .pl-paie-abs ul { margin: 4px 0; padding-left: 18px; }
  `;
  document.head.appendChild(st);
})();
