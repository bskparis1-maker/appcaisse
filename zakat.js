// =====================================================================
// ================== 🕌 ZAKAT & SADAQA (Pro, 08/12) ==================
// =====================================================================
// ZAKAT : 2,5 % de (argent dans la caisse + coffre + autres comptes + stock au prix d'achat − dettes).
//         Quand on valide, la prochaine Zakat est fixée un an hégirien plus tard (même jour du calendrier musulman).
// SADAQA : chaque jour, 1 % de ce que la boutique a généré ce jour-là (encaissé, ou bénéfice selon le réglage).
//          On note ce qui a été donné → « reste à donner ».
// Tout est enregistré dans Google Sheets (onglets « Zakat » et « Zakat_Reglages ») : le même sur tous les appareils.

const ZAKAT_TAUX = 2.5;
const zk = { charge: false, chargement: false, erreur: "", lignes: [], reglages: {}, autres: null, dettes: null, dateZakat: "" };

function zkReglages() {
  const r = zk.reglages || {};
  return {
    sadaqaTaux: Number(r.sadaqaTaux) > 0 ? Number(r.sadaqaTaux) : 1,
    sadaqaBase: r.sadaqaBase === "benefice" ? "benefice" : "ca",
    sadaqaDebut: r.sadaqaDebut || "",
    autres: Array.isArray(r.autres) ? r.autres : [],
    dettes: Number(r.dettes) || 0
  };
}

function zkEsc(s) { return typeof proEscape === "function" ? proEscape(s) : String(s == null ? "" : s); }
function zkF(n) { return fmt(Math.round(Number(n) || 0)) + " F"; }
function zkDateStr(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function zkDateFr(str) {
  const d = new Date(String(str).slice(0, 10) + "T12:00:00");
  return isNaN(d) ? "" : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// ---------- Calendrier hégirien (Umm al-Qura, intégré au navigateur) ----------
function zkHijriParts(d) {
  try {
    const parts = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(d);
    const get = (t) => parseInt((parts.find((p) => p.type === t) || {}).value, 10);
    const r = { j: get("day"), m: get("month"), a: get("year") };
    return r.j && r.m && r.a ? r : null;
  } catch (e) { return null; }
}
function zkHijriTexte(str) {
  const d = new Date(String(str).slice(0, 10) + "T12:00:00");
  try {
    return new Intl.DateTimeFormat("fr-FR-u-ca-islamic-umalqura", { day: "numeric", month: "long", year: "numeric" }).format(d);
  } catch (e) { return ""; }
}
// même jour, même mois, l'année hégirienne suivante (≈ 354 ou 355 jours)
function zkUnAnHegirien(str) {
  const d0 = new Date(String(str).slice(0, 10) + "T12:00:00");
  const h0 = zkHijriParts(d0);
  if (h0) {
    for (let k = 340; k <= 370; k++) {
      const d = new Date(d0.getTime() + k * 86400000);
      const h = zkHijriParts(d);
      if (h && h.a === h0.a + 1 && (h.m > h0.m || (h.m === h0.m && h.j >= h0.j))) return zkDateStr(d);
    }
  }
  return zkDateStr(new Date(d0.getTime() + 354 * 86400000));
}
function zkJoursAvant(str) {
  const a = new Date(todayLocalStr() + "T12:00:00"), b = new Date(String(str).slice(0, 10) + "T12:00:00");
  return Math.round((b - a) / 86400000);
}

// ---------- Serveur ----------
function zkAppel(action, payload) {
  return stockJsonp(action, Object.assign({ code: PRO_PASSWORD }, payload || {}), 30000).then((r) => {
    if (!r || !r.ok) throw new Error((r && r.error) || "réponse vide");
    return r;
  });
}
function zakatCharger() {
  if (zk.chargement) return;
  zk.chargement = true;
  zakatRendreSiVisible();
  zkAppel("zakat_get").then((r) => {
    zk.lignes = Array.isArray(r.lignes) ? r.lignes : [];
    zk.reglages = r.reglages || {};
    zk.charge = true; zk.erreur = "";
    if (!zk.reglages.sadaqaDebut) { // première ouverture : le compte de la Sadaqa démarre aujourd'hui
      zk.reglages.sadaqaDebut = todayLocalStr();
      zkAppel("zakat_reglages", { reglages: zk.reglages }).catch(() => {});
    }
  }).catch((e) => {
    zk.erreur = /unknown action|Code incorrect|réponse vide|délai/.test(e.message)
      ? "Le script Google n'a pas encore la Zakat : remplace Code.gs puis « Gérer les déploiements → ✏️ → Nouvelle version »."
      : "Google Sheets ne répond pas (" + e.message + ").";
  }).finally(() => { zk.chargement = false; zakatRendreSiVisible(); });
}
function zkSauverReglages(modif) {
  zk.reglages = Object.assign({}, zk.reglages, modif);
  zakatRendreSiVisible();
  return zkAppel("zakat_reglages", { reglages: zk.reglages }).catch((e) => alert("Réglage non enregistré dans Google Sheets : " + e.message));
}
function zakatRendreSiVisible() {
  const v = document.getElementById("view-zakat");
  if (v && !v.classList.contains("hidden")) renderZakatView();
}

// ---------- Calcul de la Zakat ----------
function zkCalcul() {
  const R = zkReglages();
  const caisse = typeof computeCaisseBalance === "function" ? computeCaisseBalance() : 0;
  const coffre = typeof computeCoffreBalance === "function" ? computeCoffreBalance() : 0;
  const stock = typeof computeStockValue === "function" ? computeStockValue() : { cost: 0, missingCost: 0, units: 0 };
  const autres = (zk.autres || R.autres).map((a) => ({ nom: String(a.nom || ""), montant: Number(a.montant) || 0 }));
  const totalAutres = autres.reduce((s, a) => s + a.montant, 0);
  const dettes = zk.dettes != null ? Number(zk.dettes) || 0 : R.dettes;
  const tresorerie = caisse + coffre + totalAutres;
  const base = Math.max(0, tresorerie + stock.cost - dettes);
  const montant = Math.round(base * ZAKAT_TAUX / 100);
  return { caisse, coffre, autres, totalAutres, tresorerie, stock: stock.cost, stockUnites: stock.units, coutManquant: stock.missingCost, dettes, base, montant };
}

function zkAutreChange(i, champ, valeur) {
  if (!zk.autres) zk.autres = zkReglages().autres.map((a) => ({ ...a }));
  if (!zk.autres[i]) return;
  zk.autres[i][champ] = champ === "montant" ? Number(valeur) || 0 : valeur;
  zkMajTotaux();
}
function zkAutreAjouter() {
  if (!zk.autres) zk.autres = zkReglages().autres.map((a) => ({ ...a }));
  zk.autres.push({ nom: "", montant: 0 });
  renderZakatView();
  const champs = document.querySelectorAll(".zk-autre-nom");
  if (champs.length) champs[champs.length - 1].focus();
}
function zkAutreRetirer(i) {
  if (!zk.autres) zk.autres = zkReglages().autres.map((a) => ({ ...a }));
  zk.autres.splice(i, 1);
  renderZakatView();
}
function zkDettesChange(v) { zk.dettes = Number(v) || 0; zkMajTotaux(); }
// met à jour les totaux sans redessiner (pour ne pas perdre le curseur pendant la saisie)
function zkMajTotaux() {
  const c = zkCalcul();
  const set = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
  set("zk-tot-autres", zkF(c.totalAutres));
  set("zk-tot-treso", zkF(c.tresorerie));
  set("zk-tot-base", zkF(c.base));
  set("zk-tot-montant", zkF(c.montant));
}

function zakatValider() {
  const c = zkCalcul();
  const date = (document.getElementById("zk-date") || {}).value || todayLocalStr();
  const prochaine = zkUnAnHegirien(date);
  if (c.base <= 0) { alert("Le total est à 0 : vérifie les montants."); return; }
  const ok = confirm(`Valider la Zakat du ${zkDateFr(date)} ?\n\n` +
    `Trésorerie : ${zkF(c.tresorerie)}\nStock au prix d'achat : ${zkF(c.stock)}\n` +
    (c.dettes ? `Dettes déduites : −${zkF(c.dettes)}\n` : "") +
    `Total : ${zkF(c.base)}\n\nZakat (2,5 %) : ${zkF(c.montant)}\n\n` +
    `Prochaine Zakat : ${zkDateFr(prochaine)} (${zkHijriTexte(prochaine)})`);
  if (!ok) return;
  const ligne = {
    id: "ZK-" + Date.now(), type: "zakat", date, montant: c.montant, prochaine,
    hijri: zkHijriTexte(date), prochaineHijri: zkHijriTexte(prochaine),
    caisse: Math.round(c.caisse), coffre: Math.round(c.coffre), autres: c.autres, stock: Math.round(c.stock),
    dettes: c.dettes, base: Math.round(c.base), taux: ZAKAT_TAUX, enregistreLe: new Date().toISOString()
  };
  const btn = document.getElementById("zk-valider");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Enregistrement…"; }
  zkAppel("zakat_add", { ligne }).then(() => {
    zk.lignes.push(ligne);
    // on garde les « autres comptes » et les dettes pour la prochaine fois
    zkSauverReglages({ autres: c.autres, dettes: c.dettes });
    zk.autres = null; zk.dettes = null;
    renderZakatView();
    alert(`✅ Zakat de ${zkF(c.montant)} enregistrée.\nProchaine Zakat : ${zkDateFr(prochaine)}.`);
  }).catch((e) => {
    alert("Zakat non enregistrée : " + e.message);
    if (btn) { btn.disabled = false; btn.textContent = "✅ Valider la Zakat"; }
  });
}

async function zkSupprimer(id) {
  const l = zk.lignes.find((x) => String(x.id) === String(id));
  if (!l) return;
  const quoi = l.type === "zakat" ? `la Zakat du ${zkDateFr(l.date)} (${zkF(l.montant)})` : `le don de Sadaqa du ${zkDateFr(l.date)} (${zkF(l.montant)})`;
  if (typeof requirePassword === "function") {
    const ok = await requirePassword({ title: "🔒 Supprimer", message: `Supprimer ${quoi} ?`, confirmLabel: "Supprimer" });
    if (!ok) return;
  } else if (!confirm(`Supprimer ${quoi} ?`)) return;
  zkAppel("zakat_supprimer", { id }).then(() => {
    zk.lignes = zk.lignes.filter((x) => String(x.id) !== String(id));
    renderZakatView();
  }).catch((e) => alert("Suppression impossible : " + e.message));
}

function zkImprimer(id) {
  const l = zk.lignes.find((x) => String(x.id) === String(id));
  if (!l) return;
  const lig = (a, b, fort) => `<tr${fort ? ' class="fort"' : ""}><td>${a}</td><td>${b}</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Zakat ${l.date}</title><style>
    body{font-family:Arial,sans-serif;max-width:620px;margin:30px auto;color:#111}
    h1{font-size:22px;margin:0 0 4px} .sous{color:#555;margin-bottom:18px}
    table{width:100%;border-collapse:collapse} td{padding:8px;border-bottom:1px solid #ddd} td:last-child{text-align:right}
    tr.fort td{font-weight:bold;font-size:17px;border-top:2px solid #111}
    .note{margin-top:18px;padding:10px;background:#f4f4f5;border-radius:6px}
  </style></head><body>
    <h1>🕌 Zakat — BSK</h1>
    <div class="sous">${zkDateFr(l.date)} • ${zkEsc(l.hijri || zkHijriTexte(l.date))}</div>
    <table>
      ${lig("Argent dans la caisse", zkF(l.caisse))}
      ${lig("Coffre", zkF(l.coffre))}
      ${(l.autres || []).map((a) => lig(zkEsc(a.nom || "Autre compte"), zkF(a.montant))).join("")}
      ${lig("Stock au prix d'achat", zkF(l.stock))}
      ${l.dettes ? lig("Dettes déduites", "−" + zkF(l.dettes)) : ""}
      ${lig("Total soumis à la Zakat", zkF(l.base), true)}
      ${lig(`Zakat (${String(l.taux || ZAKAT_TAUX).replace(".", ",")} %)`, zkF(l.montant), true)}
    </table>
    <div class="note">Prochaine Zakat : <strong>${zkDateFr(l.prochaine)}</strong> (${zkEsc(l.prochaineHijri || zkHijriTexte(l.prochaine))})</div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Autorise les fenêtres pop-up pour imprimer."); return; }
  w.document.write(html); w.document.close();
}

// ---------- Sadaqa : 1 % de ce qui est généré chaque jour ----------
function zkSadaqaJours() {
  const R = zkReglages();
  const debut = R.sadaqaDebut || todayLocalStr();
  const fin = todayLocalStr();
  const parJour = {};
  (sales || []).forEach((s) => {
    const k = dateKeyOf(s.date);
    if (!k || k < debut || k > fin) return;
    if (!parJour[k]) parJour[k] = { ca: 0, benefice: 0, ventes: 0 };
    parJour[k].ca += Number(s.total) || 0;
    parJour[k].benefice += typeof beneficeVente === "function" ? beneficeVente(s).benefice : Number(s.total) || 0;
    parJour[k].ventes++;
  });
  const jours = [];
  for (let d = new Date(debut + "T12:00:00"); zkDateStr(d) <= fin; d = new Date(d.getTime() + 86400000)) {
    const k = zkDateStr(d);
    const j = parJour[k] || { ca: 0, benefice: 0, ventes: 0 };
    const genere = R.sadaqaBase === "benefice" ? j.benefice : j.ca;
    jours.push({ date: k, genere, ventes: j.ventes, sadaqa: Math.max(0, Math.round(genere * R.sadaqaTaux / 100)) });
  }
  return jours;
}

function zkSadaqaDonner() {
  const jours = zkSadaqaJours();
  const due = jours.reduce((s, j) => s + j.sadaqa, 0);
  const donne = zk.lignes.filter((l) => l.type === "sadaqa").reduce((s, l) => s + (Number(l.montant) || 0), 0);
  const reste = Math.max(0, due - donne);
  openMoneyModal({
    title: "🤲 J'ai donné de la Sadaqa",
    info: `Reste à donner : <strong>${zkF(reste)}</strong>`,
    defaultAmount: reste || "",
    motifLabel: "Note (facultatif)",
    motifPlaceholder: "ex : mosquée, famille, daara…",
    confirmLabel: "Enregistrer le don",
    onConfirm: ({ amount, motif }) => {
      if (!(amount > 0)) return "Entre le montant donné.";
      const ligne = { id: "SD-" + Date.now(), type: "sadaqa", date: todayLocalStr(), montant: Math.round(amount), note: motif, enregistreLe: new Date().toISOString() };
      zkAppel("zakat_add", { ligne }).then(() => { zk.lignes.push(ligne); renderZakatView(); })
        .catch((e) => alert("Don non enregistré : " + e.message));
      return null;
    }
  });
}

function zkSadaqaBase(v) { zkSauverReglages({ sadaqaBase: v === "benefice" ? "benefice" : "ca" }); }
function zkSadaqaDebut(v) { if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= todayLocalStr()) zkSauverReglages({ sadaqaDebut: v }); }
function zkSadaqaTaux(v) { const n = Number(String(v).replace(",", ".")); if (n > 0 && n <= 100) zkSauverReglages({ sadaqaTaux: n }); }

// ---------- Affichage ----------
function renderZakatView() {
  const box = document.getElementById("zakat-content");
  if (!box || !isProUnlocked()) return;
  if (!zk.charge) {
    box.innerHTML = zk.erreur
      ? `<p class="pro-error">⚠️ ${zkEsc(zk.erreur)}</p><button type="button" class="secondary-btn" onclick="zakatCharger()">🔄 Réessayer</button>`
      : `<p class="help-text">⏳ Chargement depuis Google Sheets…</p>`;
    return;
  }
  const R = zkReglages();
  const c = zkCalcul();
  const auj = todayLocalStr();
  const zakats = zk.lignes.filter((l) => l.type === "zakat").sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const derniere = zakats[0];
  const carte = (label, valeur, sous = "", cls = "") =>
    `<div class="card ${cls}"><div class="label">${label}</div><div class="value">${valeur}</div>${sous ? `<div class="sub">${sous}</div>` : ""}</div>`;

  // --- bandeau échéance ---
  let echeance;
  if (!derniere) {
    echeance = `<div class="zk-echeance">🕌 Aucune Zakat enregistrée pour l'instant. Fais ton calcul ci-dessous et valide-le : l'app fixera la prochaine date (un an hégirien plus tard).</div>`;
  } else {
    const j = zkJoursAvant(derniere.prochaine);
    const cls = j <= 0 ? "due" : j <= 30 ? "bientot" : "";
    const quand = j < 0 ? `en retard de ${-j} jour${-j > 1 ? "s" : ""}` : j === 0 ? "c'est aujourd'hui" : `dans ${j} jour${j > 1 ? "s" : ""}`;
    echeance = `<div class="zk-echeance ${cls}">
      <div>Prochaine Zakat : <strong>${zkDateFr(derniere.prochaine)}</strong> — ${zkEsc(derniere.prochaineHijri || zkHijriTexte(derniere.prochaine))}</div>
      <div class="zk-compte">${j <= 0 ? "⏰ " : "⏳ "}${quand}</div>
      <div class="help-text" style="margin:4px 0 0;">Dernière Zakat : ${zkF(derniere.montant)} le ${zkDateFr(derniere.date)}</div>
    </div>`;
  }

  // --- calcul ---
  const autres = zk.autres || R.autres;
  const calcul = `
    <div class="payment-section zk-calcul">
      <h3>🧮 Calcul de la Zakat</h3>
      <table class="zk-table">
        <tr><td>💵 Argent dans la caisse <small>(automatique)</small></td><td>${zkF(c.caisse)}</td></tr>
        <tr><td>🏦 Coffre <small>(automatique)</small></td><td>${zkF(c.coffre)}</td></tr>
        ${autres.map((a, i) => `<tr><td><input class="zk-autre-nom" type="text" value="${zkEsc(a.nom)}" placeholder="ex : Banque, compte Wave…" oninput="zkAutreChange(${i},'nom',this.value)"></td>
          <td><input type="number" inputmode="numeric" min="0" value="${Number(a.montant) || ""}" placeholder="0" oninput="zkAutreChange(${i},'montant',this.value)"> <button type="button" class="link-btn" title="Retirer" onclick="zkAutreRetirer(${i})">✕</button></td></tr>`).join("")}
        <tr><td colspan="2"><button type="button" class="secondary-btn small-btn" onclick="zkAutreAjouter()">➕ Autre compte (banque, Wave, Orange Money, argent prêté…)</button></td></tr>
        <tr class="zk-sous"><td>Trésorerie</td><td id="zk-tot-treso">${zkF(c.tresorerie)}</td></tr>
        <tr><td>📦 Stock au prix d'achat <small>(${fmt(c.stockUnites)} articles, automatique)</small>
          ${c.coutManquant ? `<div class="text-neg" style="font-size:12px;">⚠️ ${c.coutManquant} produit(s) sans coût de revient : comptés à 0. Complète-les dans « 💰 Résultat ».</div>` : ""}</td><td>${zkF(c.stock)}</td></tr>
        <tr><td>➖ Dettes à payer <small>(fournisseurs… facultatif)</small></td>
          <td><input type="number" inputmode="numeric" min="0" value="${c.dettes || ""}" placeholder="0" oninput="zkDettesChange(this.value)"></td></tr>
        <tr class="zk-sous"><td>Total soumis à la Zakat</td><td id="zk-tot-base">${zkF(c.base)}</td></tr>
        <tr class="zk-total"><td>🕌 Zakat (2,5 %)</td><td id="zk-tot-montant">${zkF(c.montant)}</td></tr>
      </table>
      <div class="zk-valider">
        <label>Date de la Zakat <input type="date" id="zk-date" value="${auj}" max="${auj}"></label>
        <button type="button" id="zk-valider" class="primary-btn" onclick="zakatValider()">✅ Valider la Zakat</button>
      </div>
      <p class="help-text">Les montants automatiques sont ceux de l'app au moment du calcul : vérifie la caisse et le coffre avant de valider. La Zakat n'est due que si le total atteint le nisab (valeur de 85 g d'or).</p>
    </div>`;

  const histoZakat = zakats.length ? `
    <div class="payment-section">
      <h3>📜 Zakats enregistrées</h3>
      <table class="zk-histo"><thead><tr><th>Date</th><th>Total</th><th>Zakat</th><th>Prochaine</th><th></th></tr></thead><tbody>
      ${zakats.map((l) => `<tr>
        <td data-label="Date">${new Date(l.date + "T12:00:00").toLocaleDateString("fr-FR")}<br><small>${zkEsc(l.hijri || "")}</small></td>
        <td data-label="Total">${zkF(l.base)}</td>
        <td data-label="Zakat"><strong>${zkF(l.montant)}</strong></td>
        <td data-label="Prochaine">${new Date(l.prochaine + "T12:00:00").toLocaleDateString("fr-FR")}</td>
        <td><button type="button" class="link-btn" onclick="zkImprimer('${zkEsc(l.id)}')">🖨️</button> <button type="button" class="link-btn" onclick="zkSupprimer('${zkEsc(l.id)}')">🗑️</button></td>
      </tr>`).join("")}
      </tbody></table>
    </div>` : "";

  // --- sadaqa ---
  const jours = zkSadaqaJours();
  const due = jours.reduce((s, j) => s + j.sadaqa, 0);
  const dons = zk.lignes.filter((l) => l.type === "sadaqa").sort((a, b) => String(b.enregistreLe || b.date).localeCompare(String(a.enregistreLe || a.date)));
  const donne = dons.reduce((s, l) => s + (Number(l.montant) || 0), 0);
  const reste = due - donne;
  const jourAuj = jours[jours.length - 1] || { genere: 0, sadaqa: 0 };
  const mois = auj.slice(0, 7);
  const dueMois = jours.filter((j) => j.date.slice(0, 7) === mois).reduce((s, j) => s + j.sadaqa, 0);
  const nomBase = R.sadaqaBase === "benefice" ? "bénéfice" : "encaissé";
  const tauxTxt = String(R.sadaqaTaux).replace(".", ",");

  const sadaqa = `
    <h3 class="zk-titre">🤲 Sadaqa — ${tauxTxt} % de ce que la boutique génère chaque jour</h3>
    <div class="dashboard-summary">
      ${carte("Aujourd'hui", zkF(jourAuj.sadaqa), `${tauxTxt} % de ${zkF(jourAuj.genere)} ${nomBase}`)}
      ${carte("Ce mois", zkF(dueMois))}
      ${carte("Déjà donné", zkF(donne), `depuis le ${new Date(R.sadaqaDebut + "T12:00:00").toLocaleDateString("fr-FR")}`)}
      ${carte(reste > 0 ? "Reste à donner" : "Tout est donné", reste > 0 ? zkF(reste) : (reste < 0 ? `+${zkF(-reste)} d'avance` : "✅ 0 F"), "", "pro-net " + (reste > 0 ? "neg" : "pos"))}
    </div>
    <div style="margin:10px 0;"><button type="button" class="primary-btn" onclick="zkSadaqaDonner()">🤲 J'ai donné</button></div>
    <details class="payment-section zk-reglages">
      <summary>⚙️ Réglages de la Sadaqa</summary>
      <label>Calculée sur
        <select onchange="zkSadaqaBase(this.value)">
          <option value="ca" ${R.sadaqaBase === "ca" ? "selected" : ""}>l'argent encaissé (ventes du jour)</option>
          <option value="benefice" ${R.sadaqaBase === "benefice" ? "selected" : ""}>le bénéfice sur les ventes du jour</option>
        </select></label>
      <label>Pourcentage <input type="number" min="0.1" max="100" step="0.1" value="${R.sadaqaTaux}" onchange="zkSadaqaTaux(this.value)" style="width:80px;"> %</label>
      <label>Compter depuis le <input type="date" value="${R.sadaqaDebut}" max="${auj}" onchange="zkSadaqaDebut(this.value)"></label>
    </details>
    <div class="zk-colonnes">
      <div class="payment-section">
        <h3>📅 Jour par jour</h3><p class="help-text" style="margin-top:0;">Seuls les jours avec des ventes sont affichés.</p>
        <table class="zk-histo"><thead><tr><th>Jour</th><th>Généré</th><th>Sadaqa</th></tr></thead><tbody>
        ${jours.slice().reverse().filter((j, i) => i === 0 || j.ventes).slice(0, 31).map((j) => `<tr>
          <td data-label="Jour">${new Date(j.date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" })}</td>
          <td data-label="Généré">${zkF(j.genere)}</td>
          <td data-label="Sadaqa"><strong>${zkF(j.sadaqa)}</strong></td></tr>`).join("")}
        </tbody></table>
      </div>
      <div class="payment-section">
        <h3>🤲 Dons faits</h3>
        ${dons.length ? `<table class="zk-histo"><tbody>${dons.map((l) => `<tr>
          <td>${new Date(l.date + "T12:00:00").toLocaleDateString("fr-FR")}</td>
          <td>${zkEsc(l.note || "")}</td>
          <td><strong>${zkF(l.montant)}</strong></td>
          <td><button type="button" class="link-btn" onclick="zkSupprimer('${zkEsc(l.id)}')">🗑️</button></td></tr>`).join("")}</tbody></table>`
          : `<p class="help-text">Aucun don noté pour l'instant. Appuie sur « 🤲 J'ai donné » quand tu donnes.</p>`}
      </div>
    </div>`;

  box.innerHTML = `
    <h3 class="zk-titre">🕌 Zakat</h3>
    ${echeance}
    ${calcul}
    ${histoZakat}
    ${sadaqa}`;
}

// rafraîchit l'onglet quand les ventes sont rechargées
setInterval(() => { if (zk.charge) { const v = document.getElementById("view-zakat"); if (v && !v.classList.contains("hidden") && !document.activeElement?.closest?.("#zakat-content")) renderZakatView(); } }, 30000);
