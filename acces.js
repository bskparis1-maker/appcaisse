// =====================================================================
// ================== 👥 ACCÈS À L'APP (13/12) ==================
// =====================================================================
// • À l'ouverture, l'app demande « Qui es-tu ? » puis le mot de passe de la personne.
// • La liste des personnes autorisées est dans Google Sheets (feuille « Acces », actions acces_… de Code.gs) :
//   la même pour tous les appareils. Les mots de passe ne sont jamais écrits en clair (empreinte seulement).
// • Le code Pro (0507) ouvre toujours l'app (bouton « 👑 Luqman »).
// • Une connexion dure 8 heures, puis le mot de passe est redemandé.
// • Pro → « 👥 Accès à l'app » : ajouter une personne, changer son mot de passe, la retirer.
// • Tant que personne n'est ajouté, l'écran de connexion n'apparaît pas.
// • Sans internet : une personne déjà connectée une fois sur cet appareil peut entrer avec son mot de passe.

const ACCES_LISTE_KEY = "bsk_acces_liste";        // { personnes: [{id, nom}], at }
const ACCES_SESSION_KEY = "bsk_acces_session";    // { id, nom, jusqua }
const ACCES_HL_KEY = "bsk_acces_hors_ligne";      // { id: { sel, h } } : pour entrer sans internet
const ACCES_DUREE_H = 8;
const ACCES_NOM_PATRON = "Luqman";              // ✅ nom affiché pour l'accès avec le code Pro

const acces = {
  liste: null,         // personnes autorisées (null = jamais chargé sur cet appareil)
  serveur: "?",        // ok | absent | offline
  choisi: null,        // personne choisie sur l'écran de connexion
  essais: 0,
  pauseJusqua: 0,
  admin: null,         // liste complète (Pro)
  edition: null,       // { id, type: "mdp" | "nom" }
  occupe: false
};

const accesLire = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") || d; } catch (e) { return d; } };
const accesEcrire = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const accesEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const accesApi = (action, payload) => stockJsonp(action, payload, 15000);

// ---------- session ----------
function accesSession() {
  const s = accesLire(ACCES_SESSION_KEY, null);
  if (!s || !s.id || !(Number(s.jusqua) > Date.now())) return null;
  return s;
}
// personne connectée (pour plus tard : savoir qui a fait une vente)
function accesUtilisateur() { const s = accesSession(); return s ? s.nom : ""; }
function accesActif() { return !!(acces.liste && acces.liste.length); }

function accesOuvrirSession(id, nom, v) {
  accesEcrire(ACCES_SESSION_KEY, { id, nom, v: v || "", jusqua: Date.now() + ACCES_DUREE_H * 3600000 });
  acces.essais = 0;
  acces.choisi = null;
  accesFermerEcran();
  accesBadge();
}

function accesDeconnecter(sansQuestion) {
  if (!sansQuestion && !confirm("Se déconnecter ?\n\nIl faudra redonner le mot de passe pour utiliser l'app.")) return;
  accesEcrire(ACCES_SESSION_KEY, null);
  try { if (typeof lockPro === "function") lockPro(); } catch (e) {}
  accesBadge();
  accesVerifier();
  accesChargerListe(); // liste à jour (personnes ajoutées / retirées sur un autre appareil)
}

// ---------- vérification (au démarrage, chaque minute, au retour sur l'onglet) ----------
function accesVerifier() {
  if (!accesActif()) { accesFermerEcran(); accesBadge(); return; }
  // code Pro déjà tapé dans cet onglet = la patronne est là (ex. elle vient d'ajouter la 1re personne)
  if (!accesSession() && typeof isProUnlocked === "function" && isProUnlocked()) accesEcrire(ACCES_SESSION_KEY, { id: "patronne", nom: ACCES_NOM_PATRON, jusqua: Date.now() + ACCES_DUREE_H * 3600000 });
  const s = accesSession();
  // (v = version du mot de passe : s'il a été changé, la personne doit se reconnecter)
  if (s && (s.id === "patronne" || acces.liste.some((p) => p.id === s.id && (!p.v || !s.v || p.v === s.v)))) { accesFermerEcran(); accesBadge(); return; }
  if (s) accesEcrire(ACCES_SESSION_KEY, null); // personne retirée ou mot de passe changé entre-temps
  accesBadge();
  accesAfficherEcran();
}

async function accesChargerListe() {
  try {
    const r = await accesApi("acces_liste", null);
    if (r && r.ok) {
      acces.serveur = "ok";
      acces.liste = r.personnes || [];
      accesEcrire(ACCES_LISTE_KEY, { personnes: acces.liste, at: new Date().toISOString() });
      // retirées : on oublie aussi leur mot de passe sur cet appareil
      const hl = accesLire(ACCES_HL_KEY, {});
      Object.keys(hl).forEach((id) => { if (!acces.liste.some((p) => p.id === id && (!p.v || !hl[id].v || p.v === hl[id].v))) delete hl[id]; });
      accesEcrire(ACCES_HL_KEY, hl);
    } else if (r && /unknown action/i.test(r.error || "")) {
      acces.serveur = "absent"; // Code.gs pas encore mis à jour : pas d'écran de connexion
      if (acces.liste === null) acces.liste = [];
    }
  } catch (e) {
    acces.serveur = "offline";
    if (acces.liste === null) acces.liste = []; // jamais configuré sur cet appareil
  }
  accesVerifier();
  // écran affiché sur la liste des noms : on la met à jour (personne ajoutée / retirée)
  if (document.getElementById("acces-ecran") && accesActif()) {
    if (acces.choisi && acces.choisi.id !== "patronne" && !acces.liste.some((p) => p.id === acces.choisi.id)) acces.choisi = null;
    if (!acces.choisi) accesRendreEcran();
  }
  accesRendreSiVisible();
}

// ---------- écran de connexion ----------
function accesAfficherEcran() {
  let el = document.getElementById("acces-ecran");
  // ✅ 14/12 : écran déjà affiché avec son contenu → on ne le redessine pas (le mot de passe en cours de saisie reste)
  if (el && el.querySelector(".acces-carte") && !el.querySelector(".acces-attente")) return;
  if (!el) {
    el = document.createElement("div");
    el.id = "acces-ecran";
    (document.body || document.documentElement).appendChild(el);
  }
  document.body && document.body.classList.add("acces-bloque");
  accesRendreEcran();
}

// ✅ 14/12 : si l'écran ne peut pas se dessiner, on n'affiche JAMAIS une page blanche :
// carte de secours avec le code Pro (0507) et le message d'erreur
let accesDerniereErreur = "";
window.addEventListener("error", (e) => { accesDerniereErreur = (e && (e.message || (e.error && e.error.message))) || ""; });
function accesEcranSecours(err) {
  const el = document.getElementById("acces-ecran");
  if (!el) return;
  el.innerHTML = `<div class="acces-carte acces-secours">
    <h2>BSK - Caisse</h2>
    <p class="acces-question">🔒 Connexion</p>
    <p class="help-text">L'écran de connexion a eu un problème. ${ACCES_NOM_PATRON} peut entrer avec le code Pro.</p>
    <form onsubmit="event.preventDefault(); if (document.getElementById('acces-secours-mdp').value === PRO_PASSWORD) accesOuvrirSession('patronne', ACCES_NOM_PATRON); else document.getElementById('acces-secours-err').classList.remove('hidden');">
      <input type="password" id="acces-secours-mdp" inputmode="numeric" placeholder="Code Pro" autocomplete="off" />
      <button type="submit" class="primary-btn">Entrer</button>
    </form>
    <p class="pro-error hidden" id="acces-secours-err">Code incorrect.</p>
    <button type="button" class="secondary-btn" style="margin-top:8px;" onclick="location.reload()">🔄 Recharger la page</button>
    <p class="help-text" style="font-size:11px;margin-top:10px;">Détail pour Claude : ${accesEsc(String(err || accesDerniereErreur || "contenu vide").slice(0, 200))}</p>
  </div>`;
}
function accesFermerEcran() {
  document.getElementById("acces-ecran")?.remove();
  document.body.classList.remove("acces-bloque");
}

function accesRendreEcran(message) {
  try { accesRendreEcranSansSecours(message); }
  catch (e) { console.error("Écran de connexion :", e); accesEcranSecours(e && e.message); }
}
function accesRendreEcranSansSecours(message) {
  const el = document.getElementById("acces-ecran");
  if (!el) return;
  const nomBoutique = (typeof BOUTIQUE !== "undefined" && BOUTIQUE.nom) || "BSK";
  const tete = `<img src="logo.png" alt="" class="acces-logo" onerror="this.remove()"><h2>${accesEsc(nomBoutique)} - Caisse</h2>`;
  if (acces.liste === null) {
    el.innerHTML = `<div class="acces-carte acces-attente">${tete}<p class="help-text">⏳ Vérification de l'accès…</p>
      <button type="button" class="link-btn acces-retour" onclick="accesChoisir('patronne')">👑 ${accesEsc(ACCES_NOM_PATRON)} : entrer avec le code Pro</button></div>`;
    return;
  }
  const c = acces.choisi;
  if (!c) {
    el.innerHTML = `<div class="acces-carte">${tete}
      <p class="acces-question">👋 Qui es-tu ?</p>
      <div class="acces-noms">
        ${acces.liste.map((p) => `<button type="button" class="acces-nom" onclick="accesChoisir('${accesEsc(p.id)}')">👤 ${accesEsc(p.nom)}</button>`).join("")}
        <button type="button" class="acces-nom acces-patronne" onclick="accesChoisir('patronne')">👑 ${accesEsc(ACCES_NOM_PATRON)}</button>
      </div>
      ${acces.serveur === "offline" ? `<p class="help-text">📴 Pas d'internet : seules les personnes déjà connectées sur cet appareil peuvent entrer.</p>` : ""}
    </div>`;
    return;
  }
  const pause = Math.max(0, Math.ceil((acces.pauseJusqua - Date.now()) / 1000));
  el.innerHTML = `<div class="acces-carte">${tete}
    <p class="acces-question">${c.id === "patronne" ? "👑 " + accesEsc(ACCES_NOM_PATRON) : "👤 " + accesEsc(c.nom)}</p>
    <form onsubmit="accesEntrer(event)" autocomplete="off">
      <input type="password" id="acces-mdp" placeholder="${c.id === "patronne" ? "Code Pro" : "Mot de passe"}" ${c.id === "patronne" ? 'inputmode="numeric"' : ""} autocomplete="current-password" ${pause || acces.occupe ? "disabled" : ""} />
      <button type="submit" class="primary-btn" ${pause || acces.occupe ? "disabled" : ""}>${acces.occupe ? "⏳ Vérification…" : pause ? `⏳ Attends ${pause} s` : "Entrer"}</button>
    </form>
    <p class="pro-error ${message ? "" : "hidden"}" id="acces-erreur">${accesEsc(message || "")}</p>
    <button type="button" class="link-btn acces-retour" onclick="accesChoisir(null)">← Ce n'est pas moi</button>
  </div>`;
  if (!pause && !acces.occupe) setTimeout(() => document.getElementById("acces-mdp")?.focus(), 30);
  if (pause) setTimeout(() => { if (document.getElementById("acces-ecran") && acces.choisi === c) accesRendreEcran(message); }, 1000);
}

function accesChoisir(id) {
  if (acces.liste === null && id === "patronne") acces.liste = acces.liste || []; // pendant la vérification
  acces.choisi = id === "patronne" ? { id: "patronne", nom: ACCES_NOM_PATRON } : (acces.liste || []).find((p) => p.id === id) || null;
  accesRendreEcran();
}

async function accesEmpreinte(sel, mdp) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(sel) + String(mdp)));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function accesRate(msg) {
  acces.essais++;
  // après 3 erreurs : pause de plus en plus longue (30 s, 60 s, 90 s…)
  if (acces.essais >= 3) acces.pauseJusqua = Date.now() + 30000 * (acces.essais - 2);
  accesRendreEcran(msg);
}

async function accesEntrer(e) {
  if (e) e.preventDefault();
  const c = acces.choisi;
  const mdp = document.getElementById("acces-mdp")?.value || "";
  if (!c || !mdp || acces.occupe || acces.pauseJusqua > Date.now()) return;
  if (c.id === "patronne") {
    if (mdp === PRO_PASSWORD) accesOuvrirSession("patronne", ACCES_NOM_PATRON);
    else accesRate("Code incorrect.");
    return;
  }
  acces.occupe = true;
  accesRendreEcran();
  let r = null, horsLigne = false;
  try { r = await accesApi("acces_login", { id: c.id, mdp }); } catch (err) { horsLigne = true; }
  acces.occupe = false;
  if (horsLigne) {
    // sans internet : mot de passe déjà utilisé avec succès sur cet appareil ?
    const hl = accesLire(ACCES_HL_KEY, {})[c.id];
    if (hl && hl.h === (await accesEmpreinte(hl.sel, mdp))) { accesOuvrirSession(c.id, c.nom, hl.v); return; }
    if (hl) accesRate("Mot de passe incorrect (vérifié sans internet).");
    else accesRendreEcran("📴 Pas d'internet : impossible de vérifier ton mot de passe. Réessaie dans un instant.");
    return;
  }
  if (r && r.ok) {
    try {
      const hl = accesLire(ACCES_HL_KEY, {});
      hl[c.id] = { sel: r.sel, v: r.v || "", h: await accesEmpreinte(r.sel, mdp) };
      accesEcrire(ACCES_HL_KEY, hl);
    } catch (err) {}
    accesOuvrirSession(r.id, r.nom, r.v);
    return;
  }
  if (r && r.retire) {
    acces.liste = (acces.liste || []).filter((p) => p.id !== c.id);
    accesEcrire(ACCES_LISTE_KEY, { personnes: acces.liste, at: new Date().toISOString() });
    acces.choisi = null;
    accesVerifier();
    return;
  }
  if (r && r.bloque) { acces.pauseJusqua = Date.now() + 60000; accesRendreEcran(r.error); return; }
  accesRate((r && r.error) || "Mot de passe incorrect.");
}

// ---------- badge « 👤 nom · Se déconnecter » en haut de l'app ----------
function accesBadge() {
  const header = document.querySelector(".header");
  if (!header) return;
  let b = document.getElementById("acces-badge");
  const s = accesSession();
  if (!s || !accesActif()) { b?.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "acces-badge"; header.appendChild(b); }
  const fin = new Date(Number(s.jusqua)).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  b.innerHTML = `<span>${s.id === "patronne" ? "👑" : "👤"} <strong>${accesEsc(s.id === "patronne" ? ACCES_NOM_PATRON : s.nom)}</strong><br><small>connecté(e) jusqu'à ${fin}</small></span>
    <button type="button" class="secondary-btn small-btn" onclick="accesDeconnecter()">🚪 Se déconnecter</button>`;
}

// =====================================================================
// Pro → 👥 Accès à l'app
// =====================================================================
function accesRendreSiVisible() {
  if (!document.getElementById("view-acces")?.classList.contains("hidden") && isProUnlocked()) renderAccesView();
}

async function accesChargerAdmin() {
  try {
    const r = await accesApi("acces_admin", { code: PRO_PASSWORD });
    if (r && r.ok) { acces.serveur = "ok"; acces.admin = r.personnes || []; }
    else if (r && /unknown action/i.test(r.error || "")) acces.serveur = "absent";
    else { acces.admin = acces.admin || []; acces.serveur = "erreur"; acces.erreurAdmin = (r && r.error) || "réponse invalide"; }
  } catch (e) { acces.serveur = "offline"; }
  renderAccesView();
}

function accesDateFr(iso) {
  if (!iso) return "jamais";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function renderAccesView() {
  const box = document.getElementById("acces-content");
  if (!box || !isProUnlocked()) return;
  const statut = acces.serveur === "absent"
    ? `<p class="pro-error">⚠️ Le script Google (Code.gs) n'a pas encore l'accès à l'app : remplace Code.gs puis « Gérer les déploiements → ✏️ → Nouvelle version ».</p>`
    : acces.serveur === "offline" ? `<p class="pro-error">📴 Pas de connexion à Google Sheets : impossible de modifier les accès pour l'instant.</p>`
    : acces.serveur === "erreur" ? `<p class="pro-error">⚠️ Google Sheets refuse : ${accesEsc(acces.erreurAdmin)}</p>` : "";
  if (acces.admin === null) { box.innerHTML = statut + `<p class="help-text">⏳ Chargement…</p>`; return; }
  const actifs = acces.admin.filter((p) => p.actif), anciens = acces.admin.filter((p) => !p.actif);
  const ed = acces.edition;
  box.innerHTML = `${statut}
    <div class="payment-section">
      <h3 style="margin-top:0;">👥 Personnes autorisées</h3>
      <p class="help-text" style="margin-top:0;">${actifs.length
        ? `✅ L'écran de connexion est <strong>actif</strong> : à l'ouverture, chacun choisit son nom et tape son mot de passe. La connexion dure ${ACCES_DUREE_H} heures. Ton code Pro ouvre toujours l'app (bouton « 👑 ${accesEsc(ACCES_NOM_PATRON)} »).`
        : `L'écran de connexion n'est <strong>pas encore actif</strong> : il s'allume dès que tu ajoutes la première personne.`}</p>
      ${actifs.length ? actifs.map((p) => `<div class="acces-ligne">
        <div><strong>👤 ${accesEsc(p.nom)}</strong><br><small class="help-text">Dernière connexion : ${accesEsc(accesDateFr(p.derniere))}</small></div>
        <div class="acces-actions">
          <button type="button" class="secondary-btn small-btn" onclick="accesEditer('${accesEsc(p.id)}','mdp')">🔑 Nouveau mot de passe</button>
          <button type="button" class="secondary-btn small-btn" onclick="accesEditer('${accesEsc(p.id)}','nom')">✏️ Renommer</button>
          <button type="button" class="small-btn del-row" onclick="accesRetirer('${accesEsc(p.id)}')">🚫 Retirer l'accès</button>
        </div>
        ${ed && ed.id === p.id ? `<form class="acces-edition" onsubmit="accesValiderEdition(event)">
          ${ed.type === "mdp"
            ? `<input type="password" id="acces-ed-1" placeholder="Nouveau mot de passe" autocomplete="new-password" />
               <input type="password" id="acces-ed-2" placeholder="Retape le mot de passe" autocomplete="new-password" />`
            : `<input type="text" id="acces-ed-1" value="${accesEsc(p.nom)}" placeholder="Nom" />`}
          <button type="submit" class="primary-btn small-btn">💾 Enregistrer</button>
          <button type="button" class="secondary-btn small-btn" onclick="acces.edition=null;renderAccesView()">Annuler</button>
        </form>` : ""}
      </div>`).join("") : `<div class="task-empty">Aucune personne pour l'instant.</div>`}
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">➕ Autoriser une personne</h3>
      <form onsubmit="accesAjouter(event)" autocomplete="off">
        <div class="form-grid">
          <label>Nom (comme il s'affichera)<input type="text" id="acces-nom" placeholder="Ex : Awa" /></label>
          <label>Mot de passe (4 caractères minimum)<input type="password" id="acces-mdp1" autocomplete="new-password" /></label>
          <label>Retape le mot de passe<input type="password" id="acces-mdp2" autocomplete="new-password" /></label>
        </div>
        <button type="submit" class="primary-btn" id="acces-btn-ajouter">Ajouter</button>
      </form>
      <p class="help-text">Donne le mot de passe à la personne de vive voix. Il n'est enregistré nulle part en clair : si elle l'oublie, choisis « 🔑 Nouveau mot de passe ».</p>
    </div>

    ${anciens.length ? `<details class="payment-section" style="margin-top:12px;"><summary>🚫 Accès retirés (${anciens.length})</summary>
      <p class="help-text">${anciens.map((p) => `${accesEsc(p.nom)} <small>(dernière connexion : ${accesEsc(accesDateFr(p.derniere))})</small>`).join("<br>")}</p></details>` : ""}

    <p class="help-text" style="margin-top:12px;">ℹ️ Une personne retirée, ou dont le mot de passe change, est déconnectée sur tous les appareils dans les 5 minutes (dès qu'ils ont internet).</p>`;
}

async function accesEnvoyer(donnees, ok) {
  if (acces.occupe) return false;
  acces.occupe = true;
  try {
    const r = await accesApi("acces_save", { code: PRO_PASSWORD, ...donnees });
    if (!r || !r.ok) throw new Error((r && r.error) || "Enregistrement impossible");
    acces.admin = r.personnes || [];
    acces.edition = null;
    renderAccesView();
    accesChargerListe();
    if (ok) alert(ok);
    return true;
  } catch (e) {
    alert("⚠️ " + (e.message === "réseau" || e.message === "délai dépassé" ? "Pas de connexion à Google Sheets. Réessaie." : e.message));
    return false;
  } finally { acces.occupe = false; }
}

function accesVerifMdp(a, b) {
  if (a.length < 4) return "Le mot de passe doit avoir au moins 4 caractères.";
  if (a !== b) return "Les deux mots de passe ne sont pas pareils.";
  if (a === PRO_PASSWORD) return "Choisis un mot de passe différent de ton code Pro.";
  return null;
}

async function accesAjouter(e) {
  if (e) e.preventDefault();
  const $ = (i) => document.getElementById(i);
  const nom = $("acces-nom").value.replace(/\s+/g, " ").trim();
  if (!nom) return alert("Indique le nom de la personne.");
  const err = accesVerifMdp($("acces-mdp1").value, $("acces-mdp2").value);
  if (err) return alert(err);
  const btn = $("acces-btn-ajouter"); if (btn) { btn.disabled = true; btn.textContent = "⏳…"; }
  await accesEnvoyer({ op: "ajouter", nom, mdp: $("acces-mdp1").value }, `✅ ${nom} peut maintenant ouvrir l'app avec son mot de passe.`);
  if (btn) { btn.disabled = false; btn.textContent = "Ajouter"; }
}

function accesEditer(id, type) { acces.edition = { id, type }; renderAccesView(); setTimeout(() => document.getElementById("acces-ed-1")?.focus(), 30); }

async function accesValiderEdition(e) {
  if (e) e.preventDefault();
  const ed = acces.edition;
  if (!ed) return;
  const v1 = document.getElementById("acces-ed-1").value;
  const p = (acces.admin || []).find((x) => x.id === ed.id);
  if (ed.type === "mdp") {
    const err = accesVerifMdp(v1, document.getElementById("acces-ed-2").value);
    if (err) return alert(err);
    await accesEnvoyer({ op: "mdp", id: ed.id, mdp: v1 }, `✅ Nouveau mot de passe enregistré pour ${p ? p.nom : ""}. L'ancien ne marche plus.`);
  } else {
    const nom = v1.replace(/\s+/g, " ").trim();
    if (!nom) return alert("Indique le nom.");
    await accesEnvoyer({ op: "renommer", id: ed.id, nom });
  }
}

async function accesRetirer(id) {
  const p = (acces.admin || []).find((x) => x.id === id);
  if (!p) return;
  const ok = typeof requirePassword === "function"
    ? await requirePassword({ title: "🔒 Retirer un accès", message: `${p.nom} ne pourra plus ouvrir l'app, sur aucun appareil.`, confirmLabel: "Retirer l'accès" })
    : confirm(`Retirer l'accès de ${p.nom} ?`);
  if (!ok) return;
  await accesEnvoyer({ op: "retirer", id }, `✅ ${p.nom} n'a plus accès à l'app.`);
}

// ---------- branchement dans l'app (sous-onglet Pro, verrou) ----------
(function accesBrancher() {
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "acces")) {
    PRO_SOUS_ONGLETS.push({ view: "acces", label: "👥 Accès à l'app" });
  }
  if (typeof showView === "function") {
    const showViewAvant = showView;
    window.showView = function (viewName) {
      showViewAvant(viewName);
      if (viewName === "acces") {
        if (!applyViewLock("acces")) return;
        renderAccesView();
        accesChargerAdmin();
      }
    };
  }
  if (typeof lockPro === "function") {
    const lockProAvant = lockPro;
    window.lockPro = function () { lockProAvant(); applyViewLock("acces"); };
  }
})();

// ---------- styles ----------
(function accesStyles() {
  const st = document.createElement("style");
  st.textContent = `
    body.acces-bloque { overflow: hidden; }
    #acces-ecran { position: fixed; inset: 0; z-index: 100000; background: linear-gradient(160deg, #fff7ed, #f3f4f6); display: flex; align-items: center; justify-content: center; padding: 16px; overflow: auto; }
    .acces-carte { background: #fff; width: min(420px, 100%); border-radius: 18px; padding: 24px 20px; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.15); text-align: center; }
    .acces-carte h2 { margin: 8px 0 4px; font-size: 22px; }
    .acces-logo { width: 72px; height: 72px; object-fit: cover; border-radius: 18px; border: 2px solid #f97316; }
    .acces-question { font-size: 18px; font-weight: 700; margin: 14px 0 10px; }
    .acces-noms { display: grid; gap: 8px; }
    .acces-nom { font-size: 17px; padding: 14px; border-radius: 12px; border: 1px solid #e5e7eb; background: #f9fafb; cursor: pointer; text-align: left; }
    .acces-nom:hover, .acces-nom:focus { border-color: #f97316; background: #fff7ed; }
    .acces-patronne { background: #111827; color: #fff; border-color: #111827; }
    .acces-patronne:hover, .acces-patronne:focus { background: #374151; color: #fff; }
    .acces-carte form { display: grid; gap: 8px; }
    .acces-carte input { font-size: 18px; padding: 12px; border-radius: 10px; border: 1px solid #d1d5db; text-align: center; }
    .acces-retour { margin-top: 12px; color: #6b7280; background: none; border: none; cursor: pointer; text-decoration: underline; }
    #acces-badge { margin-left: auto; display: flex; align-items: center; gap: 8px; font-size: 13px; text-align: right; }
    #acces-badge small { color: #6b7280; }
    .acces-ligne { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
    .acces-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .acces-edition { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .acces-edition input { flex: 1; min-width: 160px; padding: 8px 10px; border-radius: 8px; border: 1px solid #d1d5db; }
    @media (max-width: 600px) { #acces-badge { flex-basis: 100%; justify-content: flex-end; } .header { flex-wrap: wrap; } }
  `;
  document.head.appendChild(st);
})();

// ✅ 14/12 : garde-fou contre la page blanche (écran présent mais vide)
setInterval(() => {
  const el = document.getElementById("acces-ecran");
  if (el && !el.querySelector(".acces-carte")) accesEcranSecours();
}, 2000);

// ---------- démarrage ----------
(function accesDemarrer() {
  const c = accesLire(ACCES_LISTE_KEY, null);
  acces.liste = c && Array.isArray(c.personnes) ? c.personnes : null;
  // déjà configuré sur cet appareil et personne de connecté : écran tout de suite
  if (acces.liste === null || (accesActif() && !accesSession())) accesAfficherEcran();
  if (acces.liste !== null) accesVerifier();
  accesChargerListe();
  setInterval(() => { if (accesActif()) { if (!accesSession()) accesVerifier(); else accesBadge(); } }, 60000);
  setInterval(() => { if (!document.hidden) accesChargerListe(); }, 5 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { accesVerifier(); accesChargerListe(); } });
})();
