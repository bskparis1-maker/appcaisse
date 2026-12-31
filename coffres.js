// =====================================================================
// ================== 🔐 SOUS-COFFRES (Pro → Coffre, 31/12) ==================
// =====================================================================
// Le coffre est rangé en 3 parties, avec chacune son argent :
//  • 🔐 Coffre principal (comme avant)
//  • 📦 Rachat produits : à chaque dépôt caisse → coffre, l'app calcule le COÛT D'ACHAT des produits vendus
//    depuis le dernier dépôt (coûts de revient de Pro) et propose de mettre cette somme ici.
//  • 🏠 Loyer & salaires : rempli à la main (au dépôt, ou par un transfert depuis le coffre principal).
// Chaque sortie, comptage et transfert demande dans quel coffre.
// Enregistrement : mêmes mouvements que le coffre (onglet « Coffre » de Google Sheets), reconnus par le motif :
//   « [PRODUITS] … » / « [LOYER] … » ; transfert = type « transfer », catégorie « principal>loyer ».
// Le solde « Coffre » utilisé ailleurs (bilan, trésorerie) reste le TOTAL des 3 coffres.
// Fichier chargé après app.js : rien n'est changé dans app.js ni dans Code.gs.

const SOUS_COFFRES = {
  principal: { tag: "", ico: "🔐", label: "Coffre principal" },
  produits: { tag: "[PRODUITS]", ico: "📦", label: "Rachat produits" },
  loyer: { tag: "[LOYER]", ico: "🏠", label: "Loyer & salaires" }
};
const scEsc = (s) => (typeof proEscape === "function" ? proEscape(s) : String(s ?? ""));
const scNom = (k) => `${SOUS_COFFRES[k].ico} ${SOUS_COFFRES[k].label}`;
const scSansTag = (motif) => String(motif || "").replace(/^\[(PRODUITS|LOYER)\]\s*/, "");

// coffre d'un mouvement (dépôt, sortie, ajustement)
function scCoffreDe(m) {
  const t = String(m.motif || "");
  if (t.indexOf("[PRODUITS]") === 0) return "produits";
  if (t.indexOf("[LOYER]") === 0) return "loyer";
  return "principal";
}
const scTransfert = (m) => { const [de, vers] = String(m.category || "").split(">"); return { de: SOUS_COFFRES[de] ? de : "principal", vers: SOUS_COFFRES[vers] ? vers : "principal" }; };

// effet d'un mouvement sur chaque coffre
function scEffet(m) {
  const e = { principal: 0, produits: 0, loyer: 0 };
  const a = Number(m.amount) || 0;
  if (m.type === "deposit") e[scCoffreDe(m)] += a;
  else if (m.type === "withdraw") e[scCoffreDe(m)] -= a;
  else if (m.type === "adjust") e[scCoffreDe(m)] += Number(m.delta) || 0;
  else if (m.type === "transfer") { const t = scTransfert(m); e[t.de] -= a; e[t.vers] += a; }
  return e;
}
function scSoldes() {
  const s = { principal: 0, produits: 0, loyer: 0 };
  (vault.moves || []).forEach((m) => { const e = scEffet(m); Object.keys(s).forEach((k) => (s[k] += e[k])); });
  return s;
}
const scSolde = (k) => scSoldes()[k];

// ---------- coût d'achat des produits vendus depuis le dernier dépôt ----------
function scDernierDepot() {
  const L = (vault.moves || []).filter((m) => m.type === "deposit" && String(m.motif || "").indexOf("[B2B]") !== 0);
  return L.reduce((d, m) => (new Date(m.at) > d ? new Date(m.at) : d), new Date(0));
}
function scCoutDepuisDepot() {
  const t0 = scDernierDepot().getTime();
  let cout = 0, nbVentes = 0;
  const sansCout = new Set();
  (sales || []).forEach((s) => {
    const t = new Date(s.date).getTime();
    if (isNaN(t) || t <= t0) return;
    nbVentes++;
    (s.items || []).forEach((it) => {
      const nom = it.name || "Produit";
      if (typeof PRO_NON_PRODUCT_ITEMS !== "undefined" && PRO_NON_PRODUCT_ITEMS.includes(proKey(nom))) return;
      const q = Number(it.qty) || 0;
      if (!q) return;
      const u = getUnitCost(nom);
      if (u === null) { sansCout.add(nom); return; }
      cout += u * q;
    });
  });
  return { cout: Math.max(0, Math.round(cout)), nbVentes, sansCout: [...sansCout], depuis: t0 ? new Date(t0) : null };
}

// =====================================================================
// Fenêtre (une seule, réutilisée)
// =====================================================================
function scFenetre(html) {
  let m = document.getElementById("sc-modal");
  if (!m) {
    m = document.createElement("div");
    m.id = "sc-modal";
    m.className = "modal hidden";
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal-content sc-carte">${html}</div>`;
  m.classList.remove("hidden");
  setTimeout(() => m.querySelector("input")?.focus(), 50);
  return m;
}
function scFermer() { document.getElementById("sc-modal")?.classList.add("hidden"); }
function scErreur(msg) { const e = document.getElementById("sc-err"); if (e) { e.textContent = msg; e.classList.remove("hidden"); } }
const scVal = (id) => Math.round(Number(document.getElementById(id)?.value) || 0);
const scChoixCoffre = (nom, sel, soldes) => `<div class="sc-choix">${Object.keys(SOUS_COFFRES).map((k) => `
  <label class="sc-opt"><input type="radio" name="${nom}" value="${k}" ${k === sel ? "checked" : ""} />
    <span>${scNom(k)}<small>${fmt(soldes[k])} F</small></span></label>`).join("")}</div>`;
const scRadio = (nom) => (document.querySelector(`input[name="${nom}"]:checked`) || {}).value || "principal";

// ---------- 🔐 Dépôt caisse → coffres ----------
function scOuvrirDepot() {
  const caisse = computeCaisseBalance();
  const C = scCoutDepuisDepot();
  const produits = Math.max(0, Math.min(C.cout, caisse));
  const principal = Math.max(0, caisse - produits);
  scFenetre(`
    <h3 style="margin-top:0;">🔐 Dépôt de la caisse dans les coffres</h3>
    <p class="help-text" style="margin-top:0;">Disponible dans la caisse : <strong>${fmt(caisse)} FCFA</strong></p>
    <div class="sc-info">📦 Coût d'achat des produits vendus ${C.depuis && C.depuis.getTime() ? `depuis le dernier dépôt (${scEsc(C.depuis.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))})` : "jusqu'ici"} :
      <strong>${fmt(C.cout)} F</strong> <small>(${C.nbVentes} vente(s))</small>
      <br>C'est ce qu'il faut mettre de côté pour <strong>racheter ces produits</strong>.
      ${C.sansCout.length ? `<br><span class="text-neg">⚠️ ${C.sansCout.length} produit(s) vendu(s) sans coût de revient sur cet appareil (comptés 0) : ${scEsc(C.sansCout.slice(0, 6).join(", "))}${C.sansCout.length > 6 ? "…" : ""}. À remplir dans Pro → Résultat → Coûts de revient.</span>` : ""}</div>
    <label>📦 Vers « Rachat produits » (FCFA)<input type="number" id="sc-d-produits" min="0" inputmode="numeric" value="${produits}" oninput="scMajDepot(${caisse})" /></label>
    <label>🏠 Vers « Loyer & salaires » (FCFA)<input type="number" id="sc-d-loyer" min="0" inputmode="numeric" value="0" oninput="scMajDepot(${caisse})" /></label>
    <label>🔐 Vers le coffre principal (FCFA)<input type="number" id="sc-d-principal" min="0" inputmode="numeric" value="${principal}" oninput="scMajDepot(${caisse})" /></label>
    <label>Note (facultatif)<input type="text" id="sc-d-note" placeholder="Ex : dépôt du matin" /></label>
    <p id="sc-d-total" class="total-label"></p>
    <p id="sc-err" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" style="margin-top:0;" onclick="scValiderDepot(${caisse})">Déposer</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="scFermer()">Annuler</button>
    </div>`);
  scMajDepot(caisse);
}
function scMajDepot(caisse) {
  const t = scVal("sc-d-produits") + scVal("sc-d-loyer") + scVal("sc-d-principal");
  const el = document.getElementById("sc-d-total");
  if (el) el.innerHTML = `Total déposé : <strong>${fmt(t)} F</strong>${t > caisse ? ` <span class="text-neg">(la caisse n'a que ${fmt(caisse)} F)</span>` : ` • reste dans la caisse : ${fmt(caisse - t)} F`}`;
}
function scValiderDepot(caisse) {
  const parts = { produits: scVal("sc-d-produits"), loyer: scVal("sc-d-loyer"), principal: scVal("sc-d-principal") };
  if (Object.values(parts).some((v) => v < 0)) return scErreur("Un montant ne peut pas être négatif.");
  const total = parts.produits + parts.loyer + parts.principal;
  if (!(total > 0)) return scErreur("Indique au moins un montant.");
  if (total > caisse) return scErreur(`La caisse ne contient que ${fmt(caisse)} FCFA.`);
  const note = (document.getElementById("sc-d-note")?.value || "").trim();
  const at = new Date().toISOString();
  const base = Date.now();
  ["produits", "loyer", "principal"].forEach((k, i) => {
    if (!parts[k]) return;
    const motif = k === "produits" ? `[PRODUITS] Rachat produits${note ? " – " + note : ""}`
      : k === "loyer" ? `[LOYER] Loyer & salaires${note ? " – " + note : ""}`
      : note || "Dépôt depuis la caisse";
    addVaultMove({ id: base + i + "-" + Math.random().toString(36).slice(2, 6), at, type: "deposit", amount: parts[k], motif });
  });
  scFermer();
  refreshProIfVisible();
  if (typeof renderCaisseBox === "function") renderCaisseBox();
  alert(`✅ ${fmt(total)} FCFA déposés :\n${Object.keys(parts).filter((k) => parts[k]).map((k) => `• ${scNom(k)} : ${fmt(parts[k])} F`).join("\n")}`);
}

// ---------- ⬆️ Sortie d'un coffre ----------
function scOuvrirSortie() {
  const s = scSoldes();
  scFenetre(`
    <h3 style="margin-top:0;">⬆️ Décaisser d'un coffre</h3>
    <p class="help-text" style="margin-top:0;">Le décaissement reste dans l'historique du coffre (il n'apparaît pas dans Frais).</p>
    <div class="liv-qui-titre">De quel coffre ?</div>
    ${scChoixCoffre("sc-s-coffre", "principal", s)}
    <label>Montant à sortir (FCFA)<input type="number" id="sc-s-montant" min="1" inputmode="numeric" /></label>
    <label>Motif (obligatoire)<input type="text" id="sc-s-motif" placeholder="Ex : achat de stock, loyer de janvier, salaire Awa…" /></label>
    <p id="sc-err" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="danger-btn" style="margin-top:0;" onclick="scValiderSortie()">Décaisser</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="scFermer()">Annuler</button>
    </div>`);
}
function scValiderSortie() {
  const k = scRadio("sc-s-coffre"), montant = scVal("sc-s-montant");
  const motif = (document.getElementById("sc-s-motif")?.value || "").trim();
  const dispo = scSolde(k);
  if (!(montant > 0)) return scErreur("Indique un montant valide.");
  if (montant > dispo) return scErreur(`${scNom(k)} ne contient que ${fmt(dispo)} FCFA.`);
  if (motif.length < 3) return scErreur("Le motif est obligatoire pour tout décaissement.");
  addVaultMove({ at: new Date().toISOString(), type: "withdraw", amount: montant, motif: (SOUS_COFFRES[k].tag ? SOUS_COFFRES[k].tag + " " : "") + motif, category: "" });
  scFermer();
  refreshProIfVisible();
  alert(`✅ ${fmt(montant)} FCFA sortis de ${scNom(k)}.`);
}

// ---------- 🔁 Transfert entre coffres ----------
function scOuvrirTransfert() {
  const s = scSoldes();
  scFenetre(`
    <h3 style="margin-top:0;">🔁 Transférer entre coffres</h3>
    <p class="help-text" style="margin-top:0;">Ex : mettre l'argent du loyer de côté, du coffre principal vers « Loyer & salaires ».</p>
    <div class="liv-qui-titre">De</div>
    ${scChoixCoffre("sc-t-de", "principal", s)}
    <div class="liv-qui-titre">Vers</div>
    ${scChoixCoffre("sc-t-vers", "loyer", s)}
    <label>Montant (FCFA)<input type="number" id="sc-t-montant" min="1" inputmode="numeric" /></label>
    <label>Note (facultatif)<input type="text" id="sc-t-note" placeholder="Ex : loyer de janvier" /></label>
    <p id="sc-err" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" style="margin-top:0;" onclick="scValiderTransfert()">Transférer</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="scFermer()">Annuler</button>
    </div>`);
}
function scValiderTransfert() {
  const de = scRadio("sc-t-de"), vers = scRadio("sc-t-vers"), montant = scVal("sc-t-montant");
  const note = (document.getElementById("sc-t-note")?.value || "").trim();
  if (de === vers) return scErreur("Choisis deux coffres différents.");
  if (!(montant > 0)) return scErreur("Indique un montant valide.");
  if (montant > scSolde(de)) return scErreur(`${scNom(de)} ne contient que ${fmt(scSolde(de))} FCFA.`);
  addVaultMove({ at: new Date().toISOString(), type: "transfer", amount: montant, category: `${de}>${vers}`, motif: `${SOUS_COFFRES[de].label} → ${SOUS_COFFRES[vers].label}${note ? " – " + note : ""}` });
  scFermer();
  refreshProIfVisible();
  alert(`✅ ${fmt(montant)} FCFA : ${scNom(de)} → ${scNom(vers)}.`);
}

// ---------- ⚖️ Comptage d'un coffre ----------
function scOuvrirComptage() {
  const s = scSoldes();
  scFenetre(`
    <h3 style="margin-top:0;">⚖️ Ajuster le solde d'un coffre (comptage)</h3>
    <p class="help-text" style="margin-top:0;">Indique le montant réellement compté. Un ajustement n'est pas une dépense.</p>
    <div class="liv-qui-titre">Quel coffre ?</div>
    ${scChoixCoffre("sc-c-coffre", "principal", s)}
    <label>Montant réel compté (FCFA)<input type="number" id="sc-c-montant" min="0" inputmode="numeric" /></label>
    <label>Motif (obligatoire)<input type="text" id="sc-c-motif" placeholder="Ex : comptage du coffre, solde de départ" /></label>
    <p id="sc-err" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" style="margin-top:0;" onclick="scValiderComptage()">Valider</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="scFermer()">Annuler</button>
    </div>`);
}
function scValiderComptage() {
  const k = scRadio("sc-c-coffre");
  const brut = document.getElementById("sc-c-montant")?.value;
  const montant = Math.round(Number(brut));
  const motif = (document.getElementById("sc-c-motif")?.value || "").trim();
  if (brut === "" || !(montant >= 0)) return scErreur("Indique un montant valide.");
  if (motif.length < 3) return scErreur("Le motif est obligatoire.");
  const avant = scSolde(k), delta = montant - avant;
  if (delta === 0) return scErreur("Le montant est identique au solde actuel.");
  addVaultMove({ at: new Date().toISOString(), type: "adjust", delta, previous: avant, amount: montant, motif: (SOUS_COFFRES[k].tag ? SOUS_COFFRES[k].tag + " " : "") + motif });
  scFermer();
  refreshProIfVisible();
}

// =====================================================================
// Affichage dans l'onglet Coffre
// =====================================================================
function scRendre() {
  const content = document.getElementById("coffre-content");
  if (!content || content.classList.contains("hidden")) return;
  const s = scSoldes();
  const total = s.principal + s.produits + s.loyer;
  const caisse = computeCaisseBalance();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  // grande case = coffre principal ; trésorerie = caisse + les 3 coffres
  set("coffre-balance", fmt(s.principal));
  const lab = document.querySelector("#coffre-content .cash-box.vault .cash-box-label");
  if (lab) lab.textContent = "🔐 Coffre principal";
  set("coffre-total", fmt(total + caisse));

  // cartes des sous-coffres
  let bloc = document.getElementById("sc-bloc");
  const box = document.querySelector("#coffre-content .cash-box.vault");
  if (!bloc && box) {
    bloc = document.createElement("div");
    bloc.id = "sc-bloc";
    box.insertAdjacentElement("afterend", bloc);
  }
  if (bloc) {
    const C = scCoutDepuisDepot();
    bloc.innerHTML = `<div class="sc-grille">
      <div class="sc-coffre produits"><div class="sc-t">📦 Rachat produits</div><div class="sc-v">${fmt(s.produits)} F</div>
        <div class="sc-s">À mettre au prochain dépôt : <strong>${fmt(C.cout)} F</strong><br><small>coût d'achat des produits vendus depuis le dernier dépôt</small>${C.sansCout.length ? `<br><small class="text-neg">⚠️ ${C.sansCout.length} produit(s) sans coût de revient</small>` : ""}</div></div>
      <div class="sc-coffre loyer"><div class="sc-t">🏠 Loyer & salaires</div><div class="sc-v">${fmt(s.loyer)} F</div>
        <div class="sc-s">Rempli à la main (au dépôt ou par un transfert)</div></div>
      <div class="sc-coffre total"><div class="sc-t">💰 Total des 3 coffres</div><div class="sc-v">${fmt(total)} F</div>
        <div class="sc-s">principal ${fmt(s.principal)} • produits ${fmt(s.produits)} • loyer ${fmt(s.loyer)}</div></div>
    </div>`;
  }
  // bouton transfert
  const actions = document.querySelector("#coffre-content .cash-actions");
  if (actions && !document.getElementById("sc-btn-transfert")) {
    const b = document.createElement("button");
    b.id = "sc-btn-transfert";
    b.className = "secondary-btn";
    b.textContent = "🔁 Transférer entre coffres";
    b.onclick = scOuvrirTransfert;
    actions.appendChild(b);
  }

  // historique : coffre de chaque opération + solde de ce coffre après l'opération
  const tbody = document.getElementById("coffre-history-body");
  if (tbody) {
    const run = { principal: 0, produits: 0, loyer: 0 };
    const L = (vault.moves || []).filter((m) => ["deposit", "withdraw", "adjust", "transfer"].includes(m.type)).sort((a, b) => new Date(a.at) - new Date(b.at));
    const rows = L.map((m) => {
      const e = scEffet(m);
      Object.keys(run).forEach((k) => (run[k] += e[k]));
      let label, montant, apres;
      if (m.type === "transfer") {
        const t = scTransfert(m);
        label = `🔁 Transfert ${SOUS_COFFRES[t.de].ico} → ${SOUS_COFFRES[t.vers].ico}`;
        montant = Number(m.amount) || 0;
        return `<tr><td>${new Date(m.at).toLocaleString("fr-FR")}</td><td>${label}</td><td>${fmt(montant)} FCFA</td><td>${scEsc(m.motif || "")}</td>
          <td>${SOUS_COFFRES[t.de].ico} ${fmt(run[t.de])} • ${SOUS_COFFRES[t.vers].ico} ${fmt(run[t.vers])}</td></tr>`;
      }
      const k = scCoffreDe(m), ico = SOUS_COFFRES[k].ico;
      if (m.type === "deposit") { label = String(m.motif || "").indexOf("[B2B]") === 0 ? "⬇️ Dépôt depuis la caisse B2B" : "⬇️ Dépôt depuis la caisse"; montant = Number(m.amount) || 0; }
      else if (m.type === "withdraw") { label = m.category ? `⬆️ Décaissement (${scEsc(m.category)})` : "⬆️ Décaissement"; montant = -(Number(m.amount) || 0); }
      else { label = "⚖️ Ajustement"; montant = Number(m.delta) || 0; }
      apres = run[k];
      return `<tr><td>${new Date(m.at).toLocaleString("fr-FR")}</td><td>${ico} ${label}</td>
        <td class="${montant >= 0 ? "amount-in" : "amount-out"}">${montant >= 0 ? "+" : "−"}${fmt(Math.abs(montant))} FCFA</td>
        <td>${scEsc(scSansTag(m.motif))}</td><td>${ico} ${fmt(apres)} FCFA</td></tr>`;
    }).reverse();
    tbody.innerHTML = rows.length ? rows.slice(0, 200).join("") : `<tr><td colspan="5">Aucune opération. Commence par « Ajuster le solde » si un coffre contient déjà de l'argent.</td></tr>`;
  }
}

// ---------- branchements (sans toucher à app.js) ----------
(function scBrancher() {
  window.openDepositModal = scOuvrirDepot;
  window.openWithdrawModal = scOuvrirSortie;
  window.openCoffreAdjustModal = scOuvrirComptage;
  // le « Coffre » utilisé ailleurs (bilan, trésorerie) = total des 3 coffres (les transferts s'annulent)
  window.computeCoffreBalance = function () { const s = scSoldes(); return s.principal + s.produits + s.loyer; };
  if (typeof renderCoffreView === "function") {
    const avant = renderCoffreView;
    window.renderCoffreView = function () {
      const r = avant.apply(this, arguments);
      try { scRendre(); } catch (e) { console.warn("Sous-coffres :", e); }
      return r;
    };
  }
  const st = document.createElement("style");
  st.textContent = `
    .sc-carte { max-width: 480px; max-height: 92vh; overflow: auto; }
    .sc-carte label { display: block; margin: 8px 0 0; }
    .sc-carte input[type=number], .sc-carte input[type=text] { width: 100%; box-sizing: border-box; padding: 9px 10px; border-radius: 8px; border: 1px solid #d1d5db; font-size: 15px; margin-top: 3px; }
    .sc-info { background: #fff7ed; border: 1px solid #fed7aa; border-radius: 10px; padding: 10px; font-size: 14px; margin: 6px 0; }
    .sc-choix { display: grid; gap: 6px; margin: 4px 0 6px; }
    .sc-opt { display: flex !important; align-items: center; gap: 8px; border: 1px solid #e5e7eb; border-radius: 10px; padding: 8px 10px; margin: 0 !important; cursor: pointer; }
    .sc-opt span { display: flex; justify-content: space-between; flex: 1; gap: 8px; }
    .sc-opt small { color: #6b7280; }
    .sc-grille { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin: 10px 0; }
    .sc-coffre { border: 1px solid #e5e7eb; border-radius: 14px; padding: 12px; background: #fff; }
    .sc-coffre.produits { border-color: #fdba74; background: #fff7ed; }
    .sc-coffre.loyer { border-color: #93c5fd; background: #eff6ff; }
    .sc-coffre .sc-t { font-weight: 700; }
    .sc-coffre .sc-v { font-size: 22px; font-weight: 800; margin: 4px 0; }
    .sc-coffre .sc-s { font-size: 13px; color: #4b5563; }
  `;
  document.head.appendChild(st);
})();
