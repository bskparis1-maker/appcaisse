// =====================================================================
// ================== 📄 DOCUMENTS & PAIE (Pro, 04/12) ==================
// =====================================================================
// Employés (Google Sheets « RH_Employes »), documents (« RH_Documents »), infos employeur (« RH_Reglages »).
// Documents A4 imprimables : fiche de paie (simple, sans cotisations), reçu d'avance (déduite de la paie suivante),
// attestation de travail, contrat de travail (CDD), certificat de fin de contrat.

const rh = { employes: [], documents: [], reglages: {}, serveur: "?", type: "paie", employeId: "", edition: null, charge: false };
const RH_CACHE_KEY = "bsk_rh_cache";
const RH_TYPES = {
  paie: "🧾 Fiche de paie",
  avance: "💵 Reçu d'avance sur salaire",
  attestation: "📄 Attestation de travail",
  contrat: "📝 Contrat de travail (CDD)",
  certificat: "🎓 Certificat de fin de contrat"
};
const RH_PRIMES_AUTO = {
  "": "Aucune",
  gerant: "Prime du gérant (Pro → Résultat)",
  "live-principale": "Prime live – liveuse principale",
  "live-assistante": "Prime live – assistante"
};
const RH_MODES = ["Espèces", "Wave", "Orange Money", "Virement"];

const rhEsc = (v) => proEscape(v == null ? "" : v);
const rhF = (n) => fmt(Math.round(Number(n) || 0));
const rhDate = (ymd) => { if (!ymd) return "…"; const d = new Date(String(ymd).slice(0, 10) + "T12:00:00"); return isNaN(d.getTime()) ? String(ymd) : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }); };
const rhMois = (ym) => { if (!ym) return ""; const d = new Date(ym + "-15T12:00:00"); return isNaN(d.getTime()) ? ym : d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }).replace(/^./, (c) => c.toUpperCase()); };
const rhEmp = (id) => rh.employes.find((e) => String(e.id) === String(id)) || null;
const rhElle = (e) => (e && e.civilite === "M." ? { il: "il", Il: "Il", e: "", le: "le", employe: "employé", salarie: "salarié", ne: "né" } : { il: "elle", Il: "Elle", e: "e", le: "la", employe: "employée", salarie: "salariée", ne: "née" });

function rhLireLocal() {
  try { const c = JSON.parse(localStorage.getItem(RH_CACHE_KEY) || "null"); if (c) { rh.employes = c.employes || []; rh.documents = c.documents || []; rh.reglages = c.reglages || {}; } } catch (e) {}
}
function rhEcrireLocal() {
  try { localStorage.setItem(RH_CACHE_KEY, JSON.stringify({ employes: rh.employes, documents: rh.documents, reglages: rh.reglages })); } catch (e) {}
}
async function rhApi(action, payload = {}) {
  const r = await stockJsonp(action, { code: PRO_PASSWORD, ...payload }, 25000);
  if (!r || !r.ok) {
    if (r && /unknown action/i.test(r.error || "")) { rh.serveur = "absent"; throw new Error("Le script Google (Code.gs) n'a pas encore les documents RH : remplace Code.gs puis « Nouvelle version »."); }
    throw new Error((r && r.error) || "Pas de réponse de Google Sheets");
  }
  rh.serveur = "ok";
  return r;
}
async function rhCharger() {
  try {
    const r = await rhApi("rh_get");
    rh.employes = r.employes || []; rh.documents = r.documents || []; rh.reglages = r.reglages || {};
    rhEcrireLocal();
  } catch (e) {
    if (rh.serveur !== "absent") rh.serveur = "offline";
  }
  rh.charge = true;
  if (!document.getElementById("view-rh")?.classList.contains("hidden")) renderRhView();
}

// ---------- nombre en lettres (francs CFA) ----------
function rhEnLettres(n) {
  n = Math.round(Math.abs(Number(n) || 0));
  if (n === 0) return "zéro";
  const U = ["", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
  const D = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
  const moinsDeCent = (x, final = true) => {
    if (x < 20) return U[x];
    const d = Math.floor(x / 10), u = x % 10;
    if (d === 7 || d === 9) return D[d] + (d === 7 && u === 1 ? " et " : "-") + U[10 + u];
    if (u === 0) return D[d] + (d === 8 && final ? "s" : "");
    return D[d] + (u === 1 && d !== 8 ? " et un" : "-" + U[u]);
  };
  const moinsDeMille = (x, final) => {
    const c = Math.floor(x / 100), r = x % 100;
    let s = c === 0 ? "" : c === 1 ? "cent" : U[c] + " cent" + (r === 0 && final ? "s" : "");
    if (r) s += (s ? " " : "") + moinsDeCent(r, final);
    return s;
  };
  const parts = [];
  const mil = Math.floor(n / 1e9), mio = Math.floor((n % 1e9) / 1e6), k = Math.floor((n % 1e6) / 1000), r = n % 1000;
  if (mil) parts.push(moinsDeMille(mil, true) + " milliard" + (mil > 1 ? "s" : ""));
  if (mio) parts.push(moinsDeMille(mio, true) + " million" + (mio > 1 ? "s" : ""));
  if (k) parts.push(k === 1 ? "mille" : moinsDeMille(k, false) + " mille");
  if (r) parts.push(moinsDeMille(r, true));
  return parts.join(" ");
}

// ---------- primes automatiques ----------
function rhPrimeAuto(emp, mois) {
  const type = emp && emp.primeAuto;
  try {
    if (type === "gerant" && typeof computePrime === "function") {
      const p = computePrime(mois + "-15");
      return { montant: p.prime, libelle: `Prime sur chiffre d'affaires (${fmt(p.taux)} % au-delà de ${fmt(p.objectif)} F ; CA ${fmt(p.ca)} F)` };
    }
    if ((type === "live-principale" || type === "live-assistante") && typeof liveCalculMois === "function") {
      const r = liveCalculMois(mois);
      return { montant: type === "live-principale" ? r.primePrincipale : r.primeAssistante, libelle: `Prime live (${r.millions} million(s) vendu(s) en live)` };
    }
  } catch (e) { console.warn("Prime auto :", e); }
  return { montant: 0, libelle: "Prime" };
}

// avances pas encore déduites d'une paie
function rhAvancesNonDeduites(empId) {
  const deduites = new Set();
  rh.documents.filter((d) => d.type === "paie").forEach((d) => ((d.data && d.data.avances) || []).forEach((a) => deduites.add(a.id)));
  return rh.documents.filter((d) => d.type === "avance" && String(d.employeId) === String(empId) && !deduites.has(d.id))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

// =====================================================================
// Vue Pro → 📄 Documents & paie
// =====================================================================
function renderRhView() {
  const box = document.getElementById("rh-content");
  if (!box || !isProUnlocked()) return;
  if (!rh.charge) { rhLireLocal(); rhCharger(); }
  const actifs = rh.employes.filter((e) => e.actif !== false);
  const anciens = rh.employes.filter((e) => e.actif === false);
  const statut = rh.serveur === "absent" ? `<p class="pro-error">⚠️ Le script Google (Code.gs) n'a pas encore les documents RH : remplace Code.gs puis « Nouvelle version ».</p>`
    : rh.serveur === "offline" ? `<p class="pro-error">📴 Pas de connexion à Google Sheets : dernière copie affichée.</p>` : "";
  const R = rh.reglages || {};
  const ligneEmp = (e) => `<tr>
      <td data-label="Employé"><strong>${rhEsc(e.civilite)} ${rhEsc(e.nom)}</strong><br><small>${rhEsc(e.poste || "")}</small></td>
      <td data-label="Contrat">${rhEsc(e.contrat || "")}${e.finContrat ? `<br><small>jusqu'au ${rhEsc(fmtDateFr(e.finContrat))}</small>` : ""}</td>
      <td data-label="Entrée">${e.entree ? rhEsc(fmtDateFr(e.entree)) : "—"}${e.actif === false && e.sortie ? `<br><small>sortie ${rhEsc(fmtDateFr(e.sortie))}</small>` : ""}</td>
      <td data-label="Salaire">${rhF(e.salaire)} F${e.primeAuto ? `<br><small>+ ${rhEsc(RH_PRIMES_AUTO[e.primeAuto])}</small>` : ""}</td>
      <td><button class="secondary-btn small-btn" onclick="rhModifierEmploye('${rhEsc(e.id)}')">✏️</button>
        <button class="primary-btn small-btn" onclick="rhChoisir('${e.actif === false ? "certificat" : "paie"}','${rhEsc(e.id)}')">📄 Document</button></td>
    </tr>`;

  box.innerHTML = `${statut}
    <div class="payment-section">
      <h3 style="margin-top:0;">👥 Employés</h3>
      ${actifs.length ? `<div class="table-wrapper"><table><thead><tr><th>Employé</th><th>Contrat</th><th>Entrée</th><th>Salaire</th><th></th></tr></thead><tbody>${actifs.map(ligneEmp).join("")}</tbody></table></div>`
        : `<div class="task-empty">Aucun employé : ajoute ton équipe (gérant, vendeuses, liveuses…).</div>`}
      ${anciens.length ? `<details style="margin-top:8px;"><summary class="help-text">Anciens employés (${anciens.length})</summary><div class="table-wrapper"><table><tbody>${anciens.map(ligneEmp).join("")}</tbody></table></div></details>` : ""}
      <div id="rh-emp-form">${rh.edition !== null ? rhFormEmploye() : `<button class="secondary-btn" style="margin-top:8px;" onclick="rhModifierEmploye('')">➕ Ajouter un employé</button>`}</div>
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">🖨️ Générer un document</h3>
      <div class="rh-types">${Object.entries(RH_TYPES).map(([k, l]) => `<button type="button" class="${rh.type === k ? "primary-btn" : "secondary-btn"} small-btn" onclick="rhChoisir('${k}')">${l}</button>`).join("")}</div>
      <label style="display:block;margin-top:8px;">Employé
        <select id="rh-emp" onchange="rh.employeId=this.value;rhRendreForm()">
          <option value="">— Choisir —</option>
          ${(rh.type === "certificat" ? rh.employes : actifs).map((e) => `<option value="${rhEsc(e.id)}" ${String(e.id) === String(rh.employeId) ? "selected" : ""}>${rhEsc(e.nom)}${e.poste ? " – " + rhEsc(e.poste) : ""}</option>`).join("")}
        </select>
      </label>
      <div id="rh-doc-form"></div>
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">📚 Documents générés</h3>
      ${rhHistorique()}
    </div>

    <details class="payment-section" style="margin-top:12px;" ${R.responsable ? "" : "open"}>
      <summary><strong>🏢 Infos de l'employeur</strong> <small class="help-text">(en-tête et signature des documents)</small></summary>
      <div class="form-grid" style="margin-top:8px;">
        <label>Nom de la boutique<input id="rh-r-nom" value="${rhEsc(R.nom || "BSK Parfums")}" /></label>
        <label>Responsable (qui signe) *<input id="rh-r-resp" value="${rhEsc(R.responsable || "")}" placeholder="Prénom et nom" /></label>
        <label>Qualité<input id="rh-r-qualite" value="${rhEsc(R.qualite || "Gérante")}" /></label>
        <label>Adresse<input id="rh-r-adresse" value="${rhEsc(R.adresse || BOUTIQUE.adresse + ", Dakar")}" /></label>
        <label>Téléphone<input id="rh-r-tel" value="${rhEsc(R.telephone || BOUTIQUE.telephone)}" /></label>
        <label>Ville (« Fait à … »)<input id="rh-r-ville" value="${rhEsc(R.ville || "Dakar")}" /></label>
        <label>NINEA<input id="rh-r-ninea" value="${rhEsc(R.ninea || "")}" placeholder="facultatif" /></label>
        <label>RCCM<input id="rh-r-rccm" value="${rhEsc(R.rccm || "")}" placeholder="facultatif" /></label>
      </div>
      <button class="primary-btn" style="margin-top:8px;" onclick="rhEnregistrerReglages()">💾 Enregistrer</button>
    </details>`;
  rhRendreForm();
}

function rhChoisir(type, empId) {
  rh.type = type;
  if (empId !== undefined) rh.employeId = empId;
  renderRhView();
  document.getElementById("rh-doc-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function rhHistorique() {
  const L = rh.documents.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!L.length) return `<div class="task-empty">Aucun document pour l'instant.</div>`;
  const avancesOuvertes = new Set(rh.employes.flatMap((e) => rhAvancesNonDeduites(e.id).map((a) => a.id)));
  return `<div class="table-wrapper"><table><thead><tr><th>Date</th><th>Document</th><th>Employé</th><th>Montant</th><th></th></tr></thead><tbody>
    ${L.slice(0, 60).map((d) => `<tr>
      <td data-label="Date">${rhEsc(new Date(d.date).toLocaleDateString("fr-FR"))}</td>
      <td data-label="Document">${rhEsc(RH_TYPES[d.type] || d.type)}${d.data && d.data.mois ? `<br><small>${rhEsc(rhMois(d.data.mois))}</small>` : ""}${d.type === "avance" ? `<br><small>${avancesOuvertes.has(d.id) ? "⏳ à déduire" : "✅ déduite"}</small>` : ""}</td>
      <td data-label="Employé">${rhEsc(d.employeNom)}</td>
      <td data-label="Montant">${d.montant ? rhF(d.montant) + " F" : "—"}</td>
      <td><button class="secondary-btn small-btn" onclick="rhReimprimer('${rhEsc(d.id)}')">🖨️</button>
        <button class="small-btn del-row" onclick="rhSupprimerDoc('${rhEsc(d.id)}')">🗑️</button></td>
    </tr>`).join("")}</tbody></table></div>`;
}

// ---------- employés ----------
function rhModifierEmploye(id) { rh.edition = id; renderRhView(); document.getElementById("rh-e-nom")?.focus(); }
function rhFormEmploye() {
  const e = rh.edition ? rhEmp(rh.edition) || {} : {};
  const v = (k, d = "") => rhEsc(e[k] !== undefined ? e[k] : d);
  return `<div class="rh-form">
    <h4 style="margin:8px 0;">${rh.edition ? "✏️ Modifier " + v("nom") : "➕ Nouvel employé"}</h4>
    <div class="form-grid">
      <label>Civilité<select id="rh-e-civ">${["Mme", "Mlle", "M."].map((c) => `<option ${e.civilite === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Prénom et nom *<input id="rh-e-nom" value="${v("nom")}" /></label>
      <label>Poste *<input id="rh-e-poste" value="${v("poste")}" placeholder="Vendeuse, Gérant, Liveuse…" /></label>
      <label>Téléphone<input id="rh-e-tel" value="${v("telephone")}" /></label>
      <label>N° pièce d'identité (CNI)<input id="rh-e-cni" value="${v("cni")}" /></label>
      <label>Adresse<input id="rh-e-adresse" value="${v("adresse")}" /></label>
      <label>Date de naissance<input type="date" id="rh-e-naissance" value="${v("naissance")}" /></label>
      <label>Date d'entrée *<input type="date" id="rh-e-entree" value="${v("entree")}" /></label>
      <label>Contrat<select id="rh-e-contrat">${["CDD", "CDI", "Stage", "Journalier"].map((c) => `<option ${e.contrat === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Fin du contrat (CDD)<input type="date" id="rh-e-fin" value="${v("finContrat")}" /></label>
      <label>Salaire mensuel (F) *<input type="number" id="rh-e-salaire" min="0" value="${v("salaire", 0)}" /></label>
      <label>Prime calculée automatiquement<select id="rh-e-prime">${Object.entries(RH_PRIMES_AUTO).map(([k, l]) => `<option value="${k}" ${String(e.primeAuto || "") === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    </div>
    ${rh.edition ? `<div class="form-grid" style="margin-top:6px;">
      <label>Date de sortie (s'il/elle quitte la boutique)<input type="date" id="rh-e-sortie" value="${v("sortie")}" /></label>
      <label>Motif de sortie<input id="rh-e-motif" value="${v("motifSortie")}" placeholder="Fin de CDD, démission…" /></label>
    </div>` : ""}
    <div class="cash-actions" style="margin-top:8px;">
      <button class="primary-btn" id="rh-e-btn" onclick="rhEnregistrerEmploye()">💾 Enregistrer</button>
      <button class="secondary-btn" onclick="rh.edition=null;renderRhView()">Annuler</button>
    </div>
  </div>`;
}
async function rhEnregistrerEmploye() {
  const $ = (i) => document.getElementById(i);
  const ancien = rh.edition ? rhEmp(rh.edition) || {} : {};
  const e = {
    ...ancien,
    id: rh.edition || "",
    civilite: $("rh-e-civ").value,
    nom: $("rh-e-nom").value.trim().replace(/\s+/g, " "),
    poste: $("rh-e-poste").value.trim(),
    telephone: $("rh-e-tel").value.trim(),
    cni: $("rh-e-cni").value.trim(),
    adresse: $("rh-e-adresse").value.trim(),
    naissance: $("rh-e-naissance").value,
    entree: $("rh-e-entree").value,
    contrat: $("rh-e-contrat").value,
    finContrat: $("rh-e-fin").value,
    salaire: Math.max(0, Number($("rh-e-salaire").value) || 0),
    primeAuto: $("rh-e-prime").value
  };
  if ($("rh-e-sortie")) { e.sortie = $("rh-e-sortie").value; e.motifSortie = $("rh-e-motif").value.trim(); e.actif = !e.sortie; }
  else e.actif = true;
  if (!e.nom || !e.poste || !e.entree) return alert("Nom, poste et date d'entrée obligatoires.");
  const btn = $("rh-e-btn"); btn.disabled = true; btn.textContent = "⏳…";
  try {
    const r = await rhApi("rh_employe", { employe: e });
    const i = rh.employes.findIndex((x) => String(x.id) === String(r.employe.id));
    if (i >= 0) rh.employes[i] = r.employe; else rh.employes.push(r.employe);
    rhEcrireLocal();
    rh.edition = null;
    rh.employeId = r.employe.id;
    renderRhView();
  } catch (err) { alert("⚠️ " + err.message); btn.disabled = false; btn.textContent = "💾 Enregistrer"; }
}

async function rhEnregistrerReglages() {
  const $ = (i) => document.getElementById(i);
  const reglages = { nom: $("rh-r-nom").value.trim(), responsable: $("rh-r-resp").value.trim(), qualite: $("rh-r-qualite").value.trim(),
    adresse: $("rh-r-adresse").value.trim(), telephone: $("rh-r-tel").value.trim(), ville: $("rh-r-ville").value.trim() || "Dakar",
    ninea: $("rh-r-ninea").value.trim(), rccm: $("rh-r-rccm").value.trim() };
  if (!reglages.responsable) return alert("Indique le nom de la personne qui signe les documents.");
  try { await rhApi("rh_reglages", { reglages }); rh.reglages = reglages; rhEcrireLocal(); renderRhView(); alert("✅ Infos de l'employeur enregistrées."); }
  catch (err) { alert("⚠️ " + err.message); }
}

// ---------- formulaire du document ----------
function rhMoisCourant() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }
function rhRendreForm() {
  const box = document.getElementById("rh-doc-form");
  if (!box) return;
  const e = rhEmp(rh.employeId);
  if (!e) { box.innerHTML = `<p class="help-text">Choisis un employé.</p>`; return; }
  const auj = todayLocalStr();
  let html = "";
  if (rh.type === "paie") {
    const mois = rhMoisCourant();
    const avs = rhAvancesNonDeduites(e.id);
    html = `<div class="form-grid">
        <label>Mois payé<input type="month" id="rh-p-mois" value="${mois}" onchange="rhPrimeMaj()" /></label>
        <label>Salaire de base (F)<input type="number" id="rh-p-base" value="${Number(e.salaire) || 0}" oninput="rhCalculPaie()" /></label>
        <label>Jours d'absence non payés<input type="number" id="rh-p-abs" min="0" value="0" oninput="rhAbsMaj()" /></label>
        <label>Retenue pour absences (F)<input type="number" id="rh-p-absm" min="0" value="0" oninput="rhCalculPaie()" /></label>
        <label><span id="rh-p-prime-lib">Prime</span> (F)<input type="number" id="rh-p-prime" min="0" value="0" oninput="rhCalculPaie()" /></label>
        <label>Autre prime / bonus : libellé<input id="rh-p-ap-lib" placeholder="Ex : bonus Tabaski" /></label>
        <label>Autre prime (F)<input type="number" id="rh-p-ap" min="0" value="0" oninput="rhCalculPaie()" /></label>
        <label>Autre retenue : libellé<input id="rh-p-ar-lib" placeholder="Ex : casse, manquant caisse" /></label>
        <label>Autre retenue (F)<input type="number" id="rh-p-ar" min="0" value="0" oninput="rhCalculPaie()" /></label>
        <label>Mode de paiement<select id="rh-p-mode">${RH_MODES.map((m) => `<option>${m}</option>`).join("")}</select></label>
        <label>Date de paiement<input type="date" id="rh-p-date" value="${auj}" /></label>
        <label>Enregistrer la paie dans Frais ?<select id="rh-p-frais"><option value="">Non</option><option value="caisse">Oui, payé avec la caisse</option><option value="coffre">Oui, payé avec le coffre</option><option value="autre">Oui, autre (banque…)</option></select></label>
      </div>
      ${avs.length ? `<div class="rh-avances"><strong>💵 Avances à déduire :</strong>${avs.map((a) => `<label><input type="checkbox" class="rh-p-av" value="${rhEsc(a.id)}" data-montant="${Number(a.montant) || 0}" checked onchange="rhCalculPaie()"> ${rhF(a.montant)} F du ${rhEsc(new Date(a.date).toLocaleDateString("fr-FR"))}${a.data && a.data.motif ? " (" + rhEsc(a.data.motif) + ")" : ""}</label>`).join("")}</div>` : ""}
      <div id="rh-p-total" class="rh-total"></div>
      <p class="help-text">⚠️ Si les salaires sont déjà dans tes charges fixes (Pro → Résultat), laisse « Enregistrer dans Frais » sur Non pour ne pas les compter deux fois.</p>`;
  } else if (rh.type === "avance") {
    html = `<div class="form-grid">
        <label>Montant de l'avance (F) *<input type="number" id="rh-a-montant" min="0" /></label>
        <label>Date<input type="date" id="rh-a-date" value="${auj}" /></label>
        <label>Mode<select id="rh-a-mode">${RH_MODES.map((m) => `<option>${m}</option>`).join("")}</select></label>
        <label>Motif<input id="rh-a-motif" placeholder="facultatif" /></label>
        <label>À déduire du salaire de<input type="month" id="rh-a-mois" value="${rhMoisCourant()}" /></label>
        <label>Enregistrer dans Frais ?<select id="rh-a-frais"><option value="caisse">Oui, sortie de la caisse</option><option value="coffre">Oui, sortie du coffre</option><option value="">Non</option></select></label>
      </div>
      <p class="help-text">L'avance sera proposée automatiquement en déduction sur la prochaine fiche de paie de ${rhEsc(e.nom)}.</p>`;
  } else if (rh.type === "attestation") {
    html = `<div class="form-grid">
        <label>Date du document<input type="date" id="rh-t-date" value="${auj}" /></label>
        <label>Remise à (facultatif)<input id="rh-t-pour" placeholder="Ex : banque, ambassade…" /></label>
      </div>`;
  } else if (rh.type === "contrat") {
    const fin = e.finContrat || (() => { const d = new Date((e.entree || auj) + "T12:00:00"); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1); return toLocalDateStr(d); })();
    html = `<div class="form-grid">
        <label>Début<input type="date" id="rh-c-debut" value="${rhEsc(e.entree || auj)}" /></label>
        <label>Fin<input type="date" id="rh-c-fin" value="${rhEsc(fin)}" /></label>
        <label>Période d'essai<input id="rh-c-essai" value="1 mois" /></label>
        <label>Salaire mensuel (F)<input type="number" id="rh-c-salaire" value="${Number(e.salaire) || 0}" /></label>
        <label>Horaires<input id="rh-c-horaires" value="${rhEsc(BOUTIQUE.horaires)}" /></label>
        <label>Lieu de travail<input id="rh-c-lieu" value="${rhEsc((rh.reglages && rh.reglages.adresse) || BOUTIQUE.adresse + ", Dakar")}" /></label>
        <label>Date de signature<input type="date" id="rh-c-date" value="${auj}" /></label>
      </div>
      <label style="display:block;margin-top:6px;">Primes (texte du contrat)<input id="rh-c-primes" value="${rhEsc(e.primeAuto === "gerant" ? "Une prime mensuelle égale à " + (typeof proSettings !== "undefined" ? proSettings.prime.taux : 5) + " % du chiffre d'affaires réalisé au-delà de " + fmt(typeof proSettings !== "undefined" ? proSettings.prime.objectif : 3000000) + " F CFA." : e.primeAuto ? "Une prime mensuelle calculée selon les ventes réalisées pendant les lives, selon les règles en vigueur dans la boutique." : "")}" style="width:100%;" /></label>
      <label style="display:block;margin-top:6px;">Missions principales<textarea id="rh-c-missions" rows="2" style="width:100%;">${rhEsc(e.poste && /g[ée]rant/i.test(e.poste) ? "Gestion de la boutique, accueil et conseil des clients, ventes et encaissements, tenue de la caisse et du stock, suivi de l'équipe." : "Accueil et conseil des clients, ventes et encaissements, rangement et mise en valeur des produits, participation à l'inventaire.")}</textarea></label>
      <p class="help-text">📌 Modèle de contrat simple. Pour un cas particulier, fais-le relire (Inspection du travail ou conseiller).</p>`;
  } else if (rh.type === "certificat") {
    html = `<div class="form-grid">
        <label>Date de sortie<input type="date" id="rh-x-sortie" value="${rhEsc(e.sortie || auj)}" /></label>
        <label>Date du document<input type="date" id="rh-x-date" value="${auj}" /></label>
      </div>
      <label style="display:flex;gap:6px;align-items:center;margin-top:6px;"><input type="checkbox" id="rh-x-libre" checked> Ajouter « libre de tout engagement »</label>`;
  }
  box.innerHTML = html + `<div class="cash-actions" style="margin-top:10px;"><button class="primary-btn" id="rh-gen-btn" onclick="rhGenerer()">🖨️ Générer et imprimer</button></div>`;
  if (rh.type === "paie") rhPrimeMaj();
}

function rhPrimeMaj() {
  const e = rhEmp(rh.employeId);
  const mois = document.getElementById("rh-p-mois")?.value;
  if (!e || !mois) return;
  const p = rhPrimeAuto(e, mois);
  document.getElementById("rh-p-prime").value = Math.round(p.montant || 0);
  document.getElementById("rh-p-prime-lib").textContent = e.primeAuto ? p.libelle : "Prime";
  rhCalculPaie();
}
function rhAbsMaj() {
  const base = Number(document.getElementById("rh-p-base").value) || 0;
  const j = Number(document.getElementById("rh-p-abs").value) || 0;
  document.getElementById("rh-p-absm").value = Math.round((base / 30) * j);
  rhCalculPaie();
}
function rhValeursPaie() {
  const $ = (i) => document.getElementById(i);
  const n = (i) => Math.max(0, Number($(i)?.value) || 0);
  const e = rhEmp(rh.employeId);
  const avances = [...document.querySelectorAll(".rh-p-av:checked")].map((x) => ({ id: x.value, montant: Number(x.dataset.montant) || 0 }));
  const v = {
    mois: $("rh-p-mois").value, base: n("rh-p-base"), joursAbs: n("rh-p-abs"), retenueAbs: n("rh-p-absm"),
    prime: n("rh-p-prime"), primeLib: e && e.primeAuto ? $("rh-p-prime-lib").textContent : "Prime",
    autrePrime: n("rh-p-ap"), autrePrimeLib: $("rh-p-ap-lib").value.trim() || "Autre prime",
    autreRetenue: n("rh-p-ar"), autreRetenueLib: $("rh-p-ar-lib").value.trim() || "Autre retenue",
    avances, mode: $("rh-p-mode").value, datePaiement: $("rh-p-date").value
  };
  v.brut = v.base - v.retenueAbs + v.prime + v.autrePrime;
  v.totalAvances = avances.reduce((t, a) => t + a.montant, 0);
  v.net = v.brut - v.totalAvances - v.autreRetenue;
  return v;
}
function rhCalculPaie() {
  const el = document.getElementById("rh-p-total");
  if (!el) return;
  const v = rhValeursPaie();
  el.innerHTML = `Salaire brut : <strong>${rhF(v.brut)} F</strong>${v.totalAvances ? ` − avances ${rhF(v.totalAvances)} F` : ""}${v.autreRetenue ? ` − retenue ${rhF(v.autreRetenue)} F` : ""}<br>
    <span style="font-size:20px;">NET À PAYER : <strong>${rhF(v.net)} F</strong></span>`;
}

// ---------- génération ----------
async function rhGenerer() {
  const e = rhEmp(rh.employeId);
  if (!e) return alert("Choisis un employé.");
  if (!(rh.reglages && rh.reglages.responsable)) { alert("Remplis d'abord les infos de l'employeur (en bas) : nom de la personne qui signe."); document.querySelector("#view-rh details")?.setAttribute("open", ""); return; }
  const $ = (i) => document.getElementById(i);
  const doc = { id: "", type: rh.type, date: new Date().toISOString(), employeId: e.id, employeNom: e.nom, montant: 0, data: {}, employe: { ...e } };
  let frais = "";
  if (rh.type === "paie") {
    const v = rhValeursPaie();
    if (!v.mois) return alert("Choisis le mois.");
    if (v.net < 0) return alert("Le net à payer est négatif : vérifie les avances et retenues.");
    if (rh.documents.some((d) => d.type === "paie" && String(d.employeId) === String(e.id) && d.data && d.data.mois === v.mois) &&
      !confirm(`Une fiche de paie de ${rhMois(v.mois)} existe déjà pour ${e.nom}. En faire une autre quand même ?`)) return;
    doc.data = v; doc.montant = v.net; frais = $("rh-p-frais").value;
  } else if (rh.type === "avance") {
    const m = Math.max(0, Number($("rh-a-montant").value) || 0);
    if (!m) return alert("Indique le montant de l'avance.");
    doc.data = { montant: m, dateAvance: $("rh-a-date").value, mode: $("rh-a-mode").value, motif: $("rh-a-motif").value.trim(), mois: $("rh-a-mois").value };
    doc.montant = m; frais = $("rh-a-frais").value;
  } else if (rh.type === "attestation") {
    doc.data = { dateDoc: $("rh-t-date").value, pour: $("rh-t-pour").value.trim() };
  } else if (rh.type === "contrat") {
    doc.data = { debut: $("rh-c-debut").value, fin: $("rh-c-fin").value, essai: $("rh-c-essai").value.trim(), salaire: Number($("rh-c-salaire").value) || 0,
      horaires: $("rh-c-horaires").value.trim(), lieu: $("rh-c-lieu").value.trim(), dateDoc: $("rh-c-date").value, primes: $("rh-c-primes").value.trim(), missions: $("rh-c-missions").value.trim() };
    if (!doc.data.debut || !doc.data.fin) return alert("Indique les dates de début et de fin.");
    doc.montant = doc.data.salaire;
  } else if (rh.type === "certificat") {
    doc.data = { sortie: $("rh-x-sortie").value, dateDoc: $("rh-x-date").value, libre: $("rh-x-libre").checked };
  }
  doc.reglages = { ...rh.reglages };
  const btn = $("rh-gen-btn"); if (btn) { btn.disabled = true; btn.textContent = "⏳ Enregistrement…"; }
  try {
    const r = await rhApi("rh_doc", { doc });
    rh.documents.push(r.doc);
    rhEcrireLocal();
    // sortie d'argent enregistrée dans Frais (facultatif)
    if (frais && (doc.type === "paie" || doc.type === "avance") && doc.montant > 0 && typeof createExpense === "function") {
      createExpense({
        category: "Salaires",
        motif: doc.type === "paie" ? `Paie ${rhMois(doc.data.mois)} – ${e.nom}` : `Avance sur salaire – ${e.nom}`,
        amount: doc.montant,
        source: frais === "autre" ? "" : frais
      });
      if (typeof renderExpensesTable === "function") renderExpensesTable();
    }
    rhImprimer(r.doc);
    renderRhView();
  } catch (err) {
    alert("⚠️ " + err.message);
    if (btn) { btn.disabled = false; btn.textContent = "🖨️ Générer et imprimer"; }
  }
}

function rhReimprimer(id) { const d = rh.documents.find((x) => x.id === id); if (d) rhImprimer(d); }
async function rhSupprimerDoc(id) {
  const d = rh.documents.find((x) => x.id === id);
  if (!d) return;
  if (!(await requireDeletePassword(`Supprimer « ${proEscape(RH_TYPES[d.type] || d.type)} » de ${proEscape(d.employeNom)} ?${d.type === "avance" ? "<br><small>L'avance ne sera plus proposée en déduction. Si elle est dans Frais, supprime-la aussi là-bas.</small>" : ""}`))) return;
  try { await rhApi("rh_supprimer_doc", { id }); rh.documents = rh.documents.filter((x) => x.id !== id); rhEcrireLocal(); renderRhView(); }
  catch (err) { alert("⚠️ " + err.message); }
}

// =====================================================================
// Documents A4 imprimables
// =====================================================================
function rhPage(titre, corps, doc) {
  const R = doc.reglages || rh.reglages || {};
  const ids = [R.ninea ? "NINEA : " + rhEsc(R.ninea) : "", R.rccm ? "RCCM : " + rhEsc(R.rccm) : ""].filter(Boolean).join(" • ");
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${rhEsc(titre)} – ${rhEsc(doc.employeNom)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: Georgia, "Times New Roman", serif; color: #111; font-size: 13.5px; line-height: 1.55; margin: 0; padding: 20px; max-width: 800px; margin: 0 auto; }
  .entete { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 22px; gap: 12px; }
  .entete img { height: 60px; }
  .entete .bout { font-size: 20px; font-weight: 700; letter-spacing: 1px; }
  .entete .petit { font-size: 11.5px; color: #333; }
  h1 { text-align: center; font-size: 20px; letter-spacing: 2px; margin: 10px 0 22px; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; }
  th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; font-size: 12px; text-transform: uppercase; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  .net { font-size: 18px; font-weight: 700; background: #fdf2f8; }
  .infos td { border: none; padding: 2px 8px 2px 0; }
  .art { margin: 12px 0; } .art b { display: block; }
  .sign { display: flex; justify-content: space-between; margin-top: 46px; gap: 30px; }
  .sign div { flex: 1; text-align: center; } .sign .zone { height: 70px; }
  .lettres { font-style: italic; margin-top: 8px; }
  .pied { margin-top: 30px; font-size: 10.5px; color: #555; text-align: center; border-top: 1px solid #ddd; padding-top: 6px; }
  .actions { text-align: center; margin: 18px 0; } .actions button { font-size: 15px; padding: 8px 18px; }
  @media print { .actions { display: none; } body { padding: 0; } }
</style></head><body>
  <div class="actions"><button onclick="window.print()">🖨️ Imprimer / PDF</button></div>
  <div class="entete">
    <div><div class="bout">${rhEsc(R.nom || "BSK")}</div>
      <div class="petit">${rhEsc(R.adresse || BOUTIQUE.adresse)}<br>Tél. ${rhEsc(R.telephone || BOUTIQUE.telephone)}${ids ? "<br>" + ids : ""}</div></div>
    <img src="${location.href.replace(/[^/]*$/, "")}logo.png" alt="" onerror="this.remove()">
  </div>
  <h1>${rhEsc(titre)}</h1>
  ${corps}
  <div class="pied">${rhEsc(R.nom || "BSK")} • ${rhEsc(R.adresse || BOUTIQUE.adresse)} • Document n° ${rhEsc(doc.id || "")}</div>
</body></html>`;
}

function rhInfosEmploye(e) {
  return `<table class="infos">
    <tr><td><strong>Nom :</strong> ${rhEsc(e.civilite)} ${rhEsc(e.nom)}</td><td><strong>Poste :</strong> ${rhEsc(e.poste)}</td></tr>
    <tr><td><strong>Date d'entrée :</strong> ${rhEsc(e.entree ? fmtDateFr(e.entree) : "—")}</td><td><strong>Contrat :</strong> ${rhEsc(e.contrat || "—")}</td></tr>
    ${e.cni || e.telephone ? `<tr><td><strong>N° CNI :</strong> ${rhEsc(e.cni || "—")}</td><td><strong>Téléphone :</strong> ${rhEsc(e.telephone || "—")}</td></tr>` : ""}
  </table>`;
}
const rhSignatures = (R, gauche, droite) => `<div class="sign">
  <div><strong>${gauche}</strong><div class="zone"></div>${rhEsc(R.responsable || "")}<br><small>${rhEsc(R.qualite || "")}</small></div>
  ${droite ? `<div><strong>${droite}</strong><div class="zone"></div></div>` : ""}
</div>`;

function rhImprimer(doc) {
  const e = doc.employe || rhEmp(doc.employeId) || { nom: doc.employeNom };
  const R = doc.reglages || rh.reglages || {};
  const g = rhElle(e);
  const ville = rhEsc(R.ville || "Dakar");
  const d = doc.data || {};
  let titre = RH_TYPES[doc.type] || "Document", corps = "";

  if (doc.type === "paie") {
    titre = "Fiche de paie";
    const lignes = [
      [`Salaire de base`, "", d.base, ""],
      d.retenueAbs ? [`Absences non payées`, `${d.joursAbs || 0} jour(s)`, "", d.retenueAbs] : null,
      d.prime ? [d.primeLib || "Prime", "", d.prime, ""] : null,
      d.autrePrime ? [d.autrePrimeLib, "", d.autrePrime, ""] : null,
      ...(d.avances || []).map((a) => { const av = rh.documents.find((x) => x.id === a.id); return ["Avance sur salaire", av ? "versée le " + new Date(av.date).toLocaleDateString("fr-FR") : "", "", a.montant]; }),
      d.autreRetenue ? [d.autreRetenueLib, "", "", d.autreRetenue] : null
    ].filter(Boolean);
    const gains = d.base + d.prime + d.autrePrime;
    const retenues = d.retenueAbs + d.totalAvances + d.autreRetenue;
    corps = `<p style="text-align:center;margin-top:-12px;"><strong>Période : ${rhEsc(rhMois(d.mois))}</strong></p>
      ${rhInfosEmploye(e)}
      <table><thead><tr><th>Rubrique</th><th>Détail</th><th class="n">Gains (F)</th><th class="n">Retenues (F)</th></tr></thead><tbody>
        ${lignes.map(([l, det, gn, rt]) => `<tr><td>${rhEsc(l)}</td><td>${rhEsc(det)}</td><td class="n">${gn ? rhF(gn) : ""}</td><td class="n">${rt ? rhF(rt) : ""}</td></tr>`).join("")}
        <tr><td colspan="2"><strong>Totaux</strong></td><td class="n"><strong>${rhF(gains)}</strong></td><td class="n"><strong>${rhF(retenues)}</strong></td></tr>
        <tr class="net"><td colspan="3">NET À PAYER</td><td class="n">${rhF(d.net)} F CFA</td></tr>
      </tbody></table>
      <p class="lettres">Arrêtée la présente fiche de paie à la somme de <strong>${rhEsc(rhEnLettres(d.net))} francs CFA</strong>.</p>
      <p>Payé le ${rhEsc(rhDate(d.datePaiement))} par ${rhEsc(d.mode || "—")}.</p>
      ${rhSignatures(R, "L'employeur", `${g.salarie === "salariée" ? "La salariée" : "Le salarié"} (« Pour acquit »)`)}
      <p style="font-size:10.5px;color:#555;margin-top:20px;">Fiche de paie simplifiée établie par l'employeur (sans cotisations sociales). À conserver sans limitation de durée.</p>`;
  } else if (doc.type === "avance") {
    titre = "Reçu d'avance sur salaire";
    corps = `<p>Je soussigné${g.e}, <strong>${rhEsc(e.civilite)} ${rhEsc(e.nom)}</strong>, ${rhEsc(e.poste || "")} chez ${rhEsc(R.nom || "BSK")}, reconnais avoir reçu ce jour de mon employeur la somme de :</p>
      <p style="text-align:center;font-size:22px;margin:18px 0;"><strong>${rhF(d.montant)} F CFA</strong><br><span style="font-size:14px;font-style:italic;">(${rhEsc(rhEnLettres(d.montant))} francs CFA)</span></p>
      <p>à titre d'<strong>avance sur salaire</strong>${d.motif ? ` (motif : ${rhEsc(d.motif)})` : ""}, versée le ${rhEsc(rhDate(d.dateAvance))} par ${rhEsc(d.mode || "—")}.</p>
      <p>J'accepte que cette somme soit déduite de mon salaire du mois de <strong>${rhEsc(rhMois(d.mois))}</strong>.</p>
      <p>Fait à ${ville}, le ${rhEsc(rhDate(d.dateAvance))}.</p>
      ${rhSignatures(R, "L'employeur", `${g.salarie === "salariée" ? "La salariée" : "Le salarié"} (« Lu et approuvé »)`)}`;
  } else if (doc.type === "attestation") {
    corps = `<p>Je soussigné(e), <strong>${rhEsc(R.responsable)}</strong>, ${rhEsc(R.qualite || "responsable")} de ${rhEsc(R.nom || "BSK")}, sise ${rhEsc(R.adresse || BOUTIQUE.adresse)},</p>
      <p>atteste que <strong>${rhEsc(e.civilite)} ${rhEsc(e.nom)}</strong>${e.naissance ? `, ${g.ne} le ${rhEsc(rhDate(e.naissance))}` : ""}${e.cni ? `, titulaire de la pièce d'identité n° ${rhEsc(e.cni)}` : ""}, est employé${g.e} dans notre établissement depuis le <strong>${rhEsc(rhDate(e.entree))}</strong> en qualité de <strong>${rhEsc(e.poste)}</strong>${e.contrat ? `, sous contrat ${rhEsc(e.contrat)}` : ""}, et y travaille à ce jour.</p>
      <p>En foi de quoi, la présente attestation lui est délivrée${d.pour ? ` pour être remise à ${rhEsc(d.pour)}` : ""} pour servir et valoir ce que de droit.</p>
      <p>Fait à ${ville}, le ${rhEsc(rhDate(d.dateDoc))}.</p>
      ${rhSignatures(R, "L'employeur (signature et cachet)", "")}`;
  } else if (doc.type === "contrat") {
    titre = "Contrat de travail à durée déterminée";
    const art = (n, t, txt) => `<div class="art"><b>Article ${n} – ${t}</b>${txt}</div>`;
    corps = `<p><strong>Entre les soussignés :</strong></p>
      <p>${rhEsc(R.nom || "BSK")}, ${rhEsc(R.adresse || BOUTIQUE.adresse)}${R.ninea ? ", NINEA " + rhEsc(R.ninea) : ""}${R.rccm ? ", RCCM " + rhEsc(R.rccm) : ""}, représentée par ${rhEsc(R.responsable)}, ${rhEsc(R.qualite || "")}, ci-après « l'Employeur »,</p>
      <p><strong>et</strong> ${rhEsc(e.civilite)} <strong>${rhEsc(e.nom)}</strong>${e.naissance ? `, ${g.ne} le ${rhEsc(rhDate(e.naissance))}` : ""}${e.cni ? `, pièce d'identité n° ${rhEsc(e.cni)}` : ""}${e.adresse ? `, demeurant à ${rhEsc(e.adresse)}` : ""}${e.telephone ? `, téléphone ${rhEsc(e.telephone)}` : ""}, ci-après « ${g.salarie === "salariée" ? "la Salariée" : "le Salarié"} »,</p>
      <p>il a été convenu ce qui suit, conformément au Code du travail du Sénégal :</p>
      ${art(1, "Engagement", `<p>L'Employeur engage ${g.salarie === "salariée" ? "la Salariée" : "le Salarié"} en qualité de <strong>${rhEsc(e.poste)}</strong>.</p>`)}
      ${art(2, "Durée", `<p>Le présent contrat est conclu pour une durée déterminée, du <strong>${rhEsc(rhDate(d.debut))}</strong> au <strong>${rhEsc(rhDate(d.fin))}</strong>. Il prendra fin de plein droit à cette date, sauf renouvellement par écrit.</p>`)}
      ${d.essai ? art(3, "Période d'essai", `<p>Le contrat ne deviendra définitif qu'à l'issue d'une période d'essai de <strong>${rhEsc(d.essai)}</strong>, pendant laquelle chaque partie peut y mettre fin sans préavis ni indemnité.</p>`) : ""}
      ${art(d.essai ? 4 : 3, "Fonctions", `<p>${rhEsc(d.missions)}</p>`)}
      ${art(d.essai ? 5 : 4, "Lieu et horaires de travail", `<p>Le travail s'effectue à ${rhEsc(d.lieu)}. Horaires : ${rhEsc(d.horaires)}, dans le respect de la durée légale du travail.</p>`)}
      ${art(d.essai ? 6 : 5, "Rémunération", `<p>${g.salarie === "salariée" ? "La Salariée" : "Le Salarié"} percevra un salaire mensuel de <strong>${rhF(d.salaire)} F CFA</strong> (${rhEsc(rhEnLettres(d.salaire))} francs CFA), payé à la fin de chaque mois.${d.primes ? " " + rhEsc(d.primes) : ""}</p>`)}
      ${art(d.essai ? 7 : 6, "Congés", `<p>${g.salarie === "salariée" ? "La Salariée" : "Le Salarié"} bénéficie des congés payés prévus par la loi, à prendre en accord avec l'Employeur.</p>`)}
      ${art(d.essai ? 8 : 7, "Obligations", `<p>${g.salarie === "salariée" ? "La Salariée" : "Le Salarié"} s'engage à exécuter son travail avec soin, à respecter les règles de la boutique, à tenir correctement la caisse et le stock qui lui sont confiés et à garder confidentielles les informations de la boutique (prix d'achat, fournisseurs, clients, chiffres).</p>`)}
      ${art(d.essai ? 9 : 8, "Litiges", `<p>Tout différend sera d'abord réglé à l'amiable ; à défaut, il sera porté devant l'Inspection du travail puis le tribunal du travail compétent de ${ville}.</p>`)}
      <p>Fait à ${ville}, le ${rhEsc(rhDate(d.dateDoc))}, en deux exemplaires originaux.</p>
      ${rhSignatures(R, "L'Employeur", `${g.salarie === "salariée" ? "La Salariée" : "Le Salarié"} (« Lu et approuvé »)`)}`;
  } else if (doc.type === "certificat") {
    titre = "Certificat de travail";
    corps = `<p>Je soussigné(e), <strong>${rhEsc(R.responsable)}</strong>, ${rhEsc(R.qualite || "responsable")} de ${rhEsc(R.nom || "BSK")}, sise ${rhEsc(R.adresse || BOUTIQUE.adresse)},</p>
      <p>certifie que <strong>${rhEsc(e.civilite)} ${rhEsc(e.nom)}</strong>${e.naissance ? `, ${g.ne} le ${rhEsc(rhDate(e.naissance))}` : ""}${e.cni ? `, pièce d'identité n° ${rhEsc(e.cni)}` : ""}, a été employé${g.e} dans notre établissement du <strong>${rhEsc(rhDate(e.entree))}</strong> au <strong>${rhEsc(rhDate(d.sortie))}</strong> en qualité de <strong>${rhEsc(e.poste)}</strong>.</p>
      ${d.libre ? `<p>${g.Il} nous quitte libre de tout engagement.</p>` : ""}
      <p>En foi de quoi, le présent certificat lui est délivré pour servir et valoir ce que de droit.</p>
      <p>Fait à ${ville}, le ${rhEsc(rhDate(d.dateDoc))}.</p>
      ${rhSignatures(R, "L'employeur (signature et cachet)", "")}`;
  }
  const html = rhPage(titre, corps, doc);
  const win = window.open("", "_blank");
  if (!win) return openTicketOverlay(html);
  win.document.open(); win.document.write(html); win.document.close();
}
