// =====================================================================
// ================== 👥 SALAIRES & PRIMES DANS LES CHARGES + MOIS DE PAIE (01/01/2027) ==================
// =====================================================================
// • Pro → Résultat → Charges fixes : les salaires des employés actifs (📄 Documents & paie) et les primes du mois
//   (🎯 Primes) sont ajoutés tout seuls. Ils ne se tapent plus à la main (une ligne « Salaires » tapée à la main
//   serait comptée deux fois : un avertissement le signale).
// • Fiche de paie : « Mois payé » = menu déroulant, le mois PASSÉ est choisi par défaut.
// Fichier chargé après rh.js, primes.js, planning.js et sources.js. Rien à changer dans Code.gs.

const PC_MOIS_NOMS = (m) => { const [y, mo] = m.split("-").map(Number); const t = new Date(y, mo - 1, 15).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); };
const pcMoisDecale = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 15); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const pcMoisActuel = () => todayLocalStr().slice(0, 7);

// ---------- salaires et primes ----------
function pcEmployes() {
  if (typeof rh === "undefined") return [];
  if (!(rh.employes || []).length && !pcCache.cacheLu && typeof rhLireLocal === "function") { pcCache.cacheLu = true; rhLireLocal(); }
  return (rh.employes || []).filter((e) => e.actif !== false && Number(e.salaire) > 0);
}
const pcMoisResultat = () => String((typeof proState !== "undefined" && proState.refDate) || todayLocalStr()).slice(0, 7);
function pcPrimes(mois) {
  if (typeof primesCalc !== "function" || typeof PRIMES_TYPES === "undefined") return { total: 0, lignes: [] };
  try {
    const c = primesCalc(mois);
    const lignes = PRIMES_TYPES.filter((k) => c[k] && c[k].prime > 0)
      .map((k) => ({ nom: `${(typeof PRIMES_INFOS !== "undefined" && PRIMES_INFOS[k] && PRIMES_INFOS[k].label) || "Prime " + k}${c[k].personne ? " – " + c[k].personne.nom : ""}`, montant: Math.round(c[k].prime) }));
    return { total: lignes.reduce((t, l) => t + l.montant, 0), lignes };
  } catch (e) { console.warn("Primes :", e); return { total: 0, lignes: [] }; }
}
// ✅ 01/01 soir : les primes (prime vendeur) utilisent le Résultat, qui utilise les charges fixes :
// sans ce garde-fou, le calcul tournait en rond et l'app ramait. Résultat gardé en mémoire quelques secondes.
const pcCache = { cle: "", val: null, at: 0, enCours: false };
const pcFenetre = { w: null };
function pcAuto() {
  const mois = pcMoisResultat();
  const cle = mois + "|" + (typeof sales !== "undefined" ? sales.length : 0) + "|" + ((typeof rh !== "undefined" && rh.employes) || []).length;
  if (pcCache.val && pcCache.cle === cle && Date.now() - pcCache.at < 5000) return pcCache.val;
  if (pcCache.enCours) return { mois, sal: [], primes: [], totalSal: 0, totalPrimes: 0, partiel: true };
  pcCache.enCours = true;
  try {
    const v = pcAutoCalcul(mois);
    pcCache.cle = cle; pcCache.val = v; pcCache.at = Date.now();
    return v;
  } finally { pcCache.enCours = false; }
}
function pcAutoCalcul(mois) {
  const sal = pcEmployes().map((e) => ({ nom: `👥 Salaire – ${e.nom}${e.poste ? " (" + e.poste + ")" : ""}`, montant: Math.round(Number(e.salaire) || 0) }));
  const pr = pcPrimes(mois);
  return { mois, sal, primes: pr.lignes.map((l) => ({ nom: "🎯 " + l.nom, montant: l.montant })), totalSal: sal.reduce((t, l) => t + l.montant, 0), totalPrimes: pr.total };
}
const pcManuelDouble = () => (proSettings.fixedCharges || []).filter((c) => /salaire|prime/i.test(c.name || "") && Number(c.amount) > 0);

function pcRendreAuto() {
  const liste = document.getElementById("pro-charges-list");
  if (!liste) return;
  let box = document.getElementById("pc-auto");
  if (!box) {
    box = document.createElement("div");
    box.id = "pc-auto";
    liste.insertAdjacentElement("beforebegin", box);
  }
  const A = pcAuto();
  const doubles = pcManuelDouble();
  const ligne = (l) => `<div class="pc-ligne"><span>${proEscape(l.nom)}</span><strong>${fmt(l.montant)} F</strong></div>`;
  box.innerHTML = `<div class="pc-auto">
      <div class="pc-titre">🔄 Ajouté automatiquement <small>(${proEscape(PC_MOIS_NOMS(A.mois))})</small></div>
      ${A.sal.length ? A.sal.map(ligne).join("") : `<div class="help-text">Aucun salaire : ajoute les employés et leur salaire dans <strong>📄 Documents & paie</strong>.</div>`}
      ${A.primes.length ? A.primes.map(ligne).join("") : `<div class="help-text">Aucune prime gagnée ce mois-ci (🎯 Primes).</div>`}
      <div class="pc-ligne pc-sous-total"><span>Salaires ${fmt(A.totalSal)} F + primes ${fmt(A.totalPrimes)} F</span><strong>${fmt(A.totalSal + A.totalPrimes)} F / mois</strong></div>
      ${doubles.length ? `<div class="pc-alerte">⚠️ Compté deux fois ? Ta charge « ${doubles.map((c) => proEscape(c.name)).join(" », « ")} » tapée à la main s'ajoute aux salaires et primes automatiques. Supprime-la (✕) ou mets-la à 0.</div>` : ""}
    </div>
    <div class="pc-titre" style="margin-top:10px;">✏️ Autres charges (à la main)</div>`;
}

// =====================================================================
// Fiche de paie : mois payé en menu déroulant, mois passé par défaut
// =====================================================================
function pcMenuMois() {
  const inp = document.getElementById("rh-p-mois");
  if (!inp || inp.tagName === "SELECT") return false;
  const actuel = pcMoisActuel();
  const defaut = pcMoisDecale(actuel, -1);
  const mois = [];
  for (let i = 1; i >= -12; i--) mois.push(pcMoisDecale(actuel, i));
  const sel = document.createElement("select");
  sel.id = "rh-p-mois";
  sel.innerHTML = mois.map((m) => `<option value="${m}" ${m === defaut ? "selected" : ""}>${PC_MOIS_NOMS(m)}${m === defaut ? " (mois passé)" : m === actuel ? " (mois en cours)" : ""}</option>`).join("");
  sel.onchange = () => rhPrimeMaj();
  inp.replaceWith(sel);
  return true;
}

// ---------- branchements ----------
(function pcBrancher() {
  if (typeof monthlyFixedTotal === "function") {
    const avant = monthlyFixedTotal;
    window.monthlyFixedTotal = function () {
      const base = avant.apply(this, arguments);
      try { const A = pcAuto(); return base + A.totalSal + A.totalPrimes; } catch (e) { return base; }
    };
  }
  if (typeof renderProChargesList === "function") {
    const avantL = renderProChargesList;
    window.renderProChargesList = function () { const r = avantL.apply(this, arguments); try { pcRendreAuto(); } catch (e) { console.warn(e); } return r; };
  }
  if (typeof renderProChargesTotal === "function") {
    const avantT = renderProChargesTotal;
    window.renderProChargesTotal = function () { const r = avantT.apply(this, arguments); try { pcRendreAuto(); } catch (e) {} return r; };
  }
  // Résultat : salaires à jour (Documents & paie est protégé par le code : chargé une fois Pro ouvert)
  if (typeof showView === "function") {
    const avantV = showView;
    window.showView = function (v) {
      avantV.apply(this, arguments);
      if ((v === "pro" || v === "bilan") && typeof isProUnlocked === "function" && isProUnlocked() && typeof rh !== "undefined" && !rh.charge && typeof rhCharger === "function") {
        rhCharger().then(() => { try { renderProChargesList(); renderProNumbers(); } catch (e) {} });
      }
    };
  }
  if (typeof rhRendreForm === "function") {
    const avantF = rhRendreForm;
    window.rhRendreForm = function () {
      const r = avantF.apply(this, arguments);
      if (rh.type === "paie" && pcMenuMois()) rhPrimeMaj(); // prime, absences… recalculées pour le mois passé
      return r;
    };
  }
  // ✅ 02/01 : fiche de paie (et autres documents RH) qui s'ouvrait en page blanche.
  // La fenêtre est ouverte DÈS le clic (avant l'enregistrement dans Google Sheets, sinon Chrome peut la bloquer
  // ou la laisser vide), puis le document y est chargé comme une vraie page (Blob) au lieu de document.write.
  if (typeof rhImprimer === "function") {
    const avantI = rhImprimer;
    window.rhImprimer = function () {
      const vraiOpen = window.open;
      window.open = function () {
        const w = pcFenetre.w && !pcFenetre.w.closed ? pcFenetre.w : vraiOpen.apply(window, arguments);
        pcFenetre.w = null;
        if (!w) return null; // pop-up bloquée : rh.js affiche le document dans l'app
        let html = "";
        return { document: {
          open() {}, write(h) { html += h; },
          close() {
            try { w.location.replace(URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))); }
            catch (e) { w.document.open(); w.document.write(html); w.document.close(); }
          }
        } };
      };
      try { return avantI.apply(this, arguments); } finally { window.open = vraiOpen; }
    };
  }
  if (typeof rhGenerer === "function") {
    const avantG = rhGenerer;
    window.rhGenerer = async function () {
      let w = null;
      try {
        w = window.open("", "_blank");
        if (w) w.document.write(`<!DOCTYPE html><meta charset="utf-8"><title>Préparation…</title><p style="font-family:Arial;padding:30px;font-size:18px;">⏳ Préparation du document…</p>`);
      } catch (e) { w = null; }
      pcFenetre.w = w;
      try { return await avantG.apply(this, arguments); }
      finally { if (pcFenetre.w === w && w && !w.closed) w.close(); pcFenetre.w = null; } // pas utilisée (erreur, champ manquant…)
    };
  }
  const st = document.createElement("style");
  st.textContent = `
    .pc-auto { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; }
    .pc-titre { font-weight: 700; margin-bottom: 4px; } .pc-titre small { font-weight: 400; color: #6b7280; }
    .pc-ligne { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px dashed #d1fae5; font-size: 14px; }
    .pc-sous-total { border-bottom: none; margin-top: 4px; }
    .pc-alerte { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 6px 8px; margin-top: 6px; font-size: 13px; }
  `;
  document.head.appendChild(st);
})();
