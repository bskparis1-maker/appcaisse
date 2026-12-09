// =====================================================================
// ================== 🤖 AGENT DU JOUR (Clients, 09/12) ==================
// =====================================================================
// Chaque jour, l'agent choisit N clients à qui envoyer un message « nouveautés »,
// avec des règles qui protègent le compte WhatsApp Business :
//  • un nombre limité de messages par jour (réglable, 50 maximum) ;
//  • jamais deux fois le même client en peu de temps (14 jours par défaut, toutes relances confondues) ;
//  • pas de message à qui vient d'acheter (7 j) ni à qui a son anniversaire (il reçoit déjà un message) ;
//  • en priorité des clients qui ont déjà acheté (ils connaissent BSK) : les « jamais acheté » = 20 % max ;
//  • des messages tous différents (plusieurs versions + prénom + produit préféré) ;
//  • une pause de 45 à 90 s entre deux envois ;
//  • « Réponds STOP » à la fin, et les clients STOP ne reçoivent plus rien.
// Partagé entre tous les appareils via la feuille « Relances » :
//   pub:ID (message de l'agent envoyé), stop:ID (cat « stop » ou « actif »), agent:reglages (cat = réglages en JSON).

const AGENT_PASSES_KEY = "bsk_agent_passes";       // clients passés aujourd'hui (cet appareil)
const AGENT_PAUSE_KEY = "bsk_agent_pause_jusqua";  // heure à partir de laquelle on peut envoyer le suivant
const AGENT_MAX_PAR_JOUR = 50;
const agentEtat = { ouvert: null, timer: null, brouillon: {} };

// ---------- 🔒 verrou de l'agent et des messages (09/12) ----------
// L'onglet Clients reste ouvert à tous ; l'agent, l'envoi des messages WhatsApp et la modification
// des messages demandent le code. Déverrouillé 30 min (prolongé à chaque utilisation), sur cet onglet seulement.
const MESSAGES_UNLOCK_KEY = "bsk_messages_unlock";
const MESSAGES_UNLOCK_MIN = 30;
function messagesDeverrouilles() {
  const t = Number(sessionStorage.getItem(MESSAGES_UNLOCK_KEY) || 0);
  if (t && Date.now() - t < MESSAGES_UNLOCK_MIN * 60000) return true;
  if (t) sessionStorage.removeItem(MESSAGES_UNLOCK_KEY);
  return false;
}
function messagesProlonger() { if (messagesDeverrouilles()) sessionStorage.setItem(MESSAGES_UNLOCK_KEY, String(Date.now())); }
async function messagesDemanderCode() {
  if (messagesDeverrouilles()) return true;
  const ok = await requirePassword({ title: "🔒 Agent et messages", message: "Entre le code pour utiliser l'agent du jour et envoyer des messages aux clients.", confirmLabel: "Déverrouiller" });
  if (!ok) return false;
  sessionStorage.setItem(MESSAGES_UNLOCK_KEY, String(Date.now()));
  renderClientsTable();
  return true;
}
function messagesVerrouiller() {
  sessionStorage.removeItem(MESSAGES_UNLOCK_KEY);
  renderClientsTable();
}
// re-verrouille tout seul après 30 min sans utilisation
setInterval(() => {
  const ouvert = document.querySelector("#agent-jour .agent-verrou-btn");
  if (ouvert && !messagesDeverrouilles()) renderClientsTable();
}, 30000);

function agentReglages() {
  let r = {};
  try { r = JSON.parse((loadRelances()["agent:reglages"] || {}).cat || "{}") || {}; } catch (e) { r = {}; }
  return {
    nb: Math.min(AGENT_MAX_PAR_JOUR, Math.max(5, Number(r.nb) || 20)),
    delai: Math.max(7, Number(r.delai) || 14),
    nouveautes: String(r.nouveautes || "").trim(),
    offre: String(r.offre || "").trim()
  };
}
function agentSauverReglages() {
  if (!messagesDeverrouilles()) { messagesDemanderCode(); return; }
  messagesProlonger();
  const $ = (id) => document.getElementById(id);
  const r = {
    nb: Math.min(AGENT_MAX_PAR_JOUR, Math.max(5, Number($("agent-nb").value) || 20)),
    delai: Math.max(7, Number($("agent-delai").value) || 14),
    nouveautes: $("agent-nouveautes").value.trim().slice(0, 200),
    offre: $("agent-offre").value.trim().slice(0, 150)
  };
  noterRelances([{ cle: "agent:reglages", at: new Date().toISOString(), cat: JSON.stringify(r) }]);
  agentEtat.brouillon = {};
  renderAgentJour(true);
  const ok = $("agent-reglages-ok");
  if (ok) { ok.textContent = "✅ Enregistré (pour tous les appareils)"; setTimeout(() => { ok.textContent = ""; }, 3000); }
}

function agentHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function agentAujourdhui() { return todayLocalStr(); }
function agentPasses() {
  try {
    const p = JSON.parse(localStorage.getItem(AGENT_PASSES_KEY) || "{}");
    return p.date === agentAujourdhui() ? p.ids || [] : [];
  } catch (e) { return []; }
}
function agentEstStop(id) { return ((loadRelances()["stop:" + id] || {}).cat) === "stop"; }
function agentPrenom(c) {
  let p = String(c.name || "").trim().split(/\s+/)[0] || "";
  if (/^client$/i.test(p) || !/[^\W\d_]/.test(p)) p = "";
  return p;
}

// ---------- choix des clients du jour ----------
function agentGroupe(x) {
  if (x.st.achats === 0) return "jamais";
  if (x.seg.cle === "risque" || x.seg.cle === "perdu") return "revenir";
  if (x.seg.cle === "nouveau") return "nouveau";
  return "fidele";
}
function agentRaison(x) {
  const g = agentGroupe(x);
  if (x.rythme && x.rythme.aRecontacter) return `🔁 achète tous les ~${x.rythme.intervalle} j : c'est bientôt le moment`;
  if (g === "revenir") return `${x.seg.ico} ${x.seg.label} : pas d'achat depuis ${x.st.joursDepuis} j`;
  if (g === "nouveau") return `🌱 un seul achat, il y a ${x.st.joursDepuis} j : à faire revenir`;
  if (g === "jamais") return "💤 a contacté BSK mais n'a jamais acheté";
  return `${x.seg.ico} ${x.seg.label} : ${x.st.achats} achats, ${fmt(x.st.total)} F`;
}
function agentScore(x) {
  const base = { risque: 60, perdu: 30, champion: 45, fidele: 50, nouveau: 40, jamais: 15 }[x.seg.cle] || 20;
  return base + (x.rythme && x.rythme.aRecontacter ? 25 : 0) + Math.min(10, x.st.total / 10000)
    + (x.relanceJours === null ? 8 : 0) + (agentHash(x.c.id + agentAujourdhui()) % 100) / 25; // petit hasard du jour
}

function agentListeDuJour() {
  const R = agentReglages();
  const rel = loadRelances();
  const auj = agentAujourdhui();
  const L = computeRelanceLists();
  const envoyesAuj = [], candidats = [];
  const passes = agentPasses();
  L.all.forEach((x) => {
    const id = String(x.c.id);
    const pub = rel["pub:" + id];
    if (pub && toLocalDateStr(new Date(pub.at)) === auj) { envoyesAuj.push(x); return; }
    if (agentEstStop(id) || passes.includes(id)) return;
    if (clientPhoneKey(x.c.phone).length < 9) return;
    if (x.doublons && x.doublons.length && x.doublons.some((d) => String(d.c.id) < id)) return; // un seul message par numéro
    if (x.relanceJours !== null && x.relanceJours < R.delai) return;          // contacté récemment
    if (x.st.joursDepuis !== null && x.st.joursDepuis < 7) return;            // vient d'acheter
    if (isClientBirthdaySoon(x.c)) return;                                    // reçoit le message d'anniversaire
    candidats.push(x);
  });
  candidats.sort((a, b) => agentScore(b) - agentScore(a));
  const reste = Math.max(0, R.nb - envoyesAuj.length);
  const maxJamais = Math.max(1, Math.round(R.nb * 0.2)) - envoyesAuj.filter((x) => x.st.achats === 0).length;
  const choix = [];
  let nJamais = 0;
  for (const x of candidats) {
    if (choix.length >= reste) break;
    if (x.st.achats === 0) { if (nJamais >= maxJamais) continue; nJamais++; }
    choix.push(x);
  }
  return { R, envoyesAuj, aEnvoyer: choix, candidats: candidats.length };
}

// ---------- message (plusieurs versions pour ne jamais envoyer le même texte) ----------
const AGENT_MESSAGES = {
  fidele: [
    "Bonjour {prenom} 💛\n\nTu fais partie de nos clientes fidèles, alors tu es parmi les premières à le savoir : {nouveautes} chez BSK 😍",
    "Coucou {prenom} 😊\n\nPetite info rien que pour toi : {nouveautes} ✨ Comme tu aimes {produit}, je pense que ça va te plaire !",
    "Bonjour {prenom} 👋🏽\n\nC'est BSK ! Du nouveau en boutique : {nouveautes} 🛍️ Tu veux qu'on t'en mette de côté ?",
    "Hello {prenom} 🌸\n\nJ'ai pensé à toi en recevant nos nouveautés : {nouveautes}. Tu passes les sentir cette semaine ?"
  ],
  revenir: [
    "Bonjour {prenom} 👋🏽\n\nÇa fait un petit moment ! On pense à toi chez BSK 💛 Bonne nouvelle : {nouveautes}.",
    "Coucou {prenom} 🥰\n\nTu nous manques chez BSK ! {nouveautes} : passe les sentir quand tu veux 😉",
    "Bonjour {prenom} 😊\n\nC'est BSK ! Ton {produit} est toujours là, et en plus {nouveautes} ✨ On peut aussi te livrer 🛵"
  ],
  nouveau: [
    "Bonjour {prenom} 😊\n\nMerci encore pour ton achat chez BSK ! J'espère que ton {produit} te plaît. Pour info, {nouveautes} 😍",
    "Coucou {prenom} 👋🏽\n\nC'est BSK ! Tu es venue nous voir il y a quelques semaines, merci 💛 {nouveautes}, ça pourrait te plaire !"
  ],
  jamais: [
    "Bonjour {prenom} 👋🏽\n\nC'est BSK, la boutique de parfums à Dakar. Tu nous avais contactés : {nouveautes}. Tu veux qu'on te conseille ? On livre partout à Dakar 🛵",
    "Bonjour {prenom} 😊\n\nIci BSK ! Merci de nous avoir écrit il y a quelque temps. {nouveautes} : je peux t'envoyer des photos si tu veux 📸"
  ]
};
const AGENT_FIN = [
  "Réponds-moi directement ici si tu veux plus d'infos 💬",
  "Écris-moi ici, je te réponds avec plaisir 😊",
  "Je reste dispo ici pour toutes tes questions 💬"
];
const AGENT_STOP = "(Réponds STOP si tu préfères ne plus recevoir nos nouveautés.)";

function agentMessage(x) {
  const R = agentReglages();
  const g = agentGroupe(x);
  const h = agentHash(String(x.c.id) + agentAujourdhui());
  const produit = x.st.produitFavori || "";
  let versions = AGENT_MESSAGES[g].map((t, i) => [t, i]);
  if (!produit) versions = versions.filter(([t]) => !t.includes("{produit}"));
  const [modele] = versions[h % versions.length];
  let nouv = R.nouveautes || "de nouveaux parfums et brumes viennent d'arriver";
  // « la brume Vanille » → « la brume Vanille vient d'arriver » si la patronne n'a pas mis de verbe
  if (R.nouveautes && !/(arriv|nouveau|disponible|reçu|recu)/i.test(R.nouveautes)) nouv = R.nouveautes + (/ et |,|\bles\b|\bdes\b/i.test(R.nouveautes) ? " viennent d'arriver" : " vient d'arriver");
  let txt = modele.replace(/\{nouveautes\}/g, nouv).replace(/\{produit\}/g, produit).replace(/\{prenom\}/g, agentPrenom(x.c));
  txt = txt.replace(/(^|[.!?…]\s+|\n)([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase()); // majuscule en début de phrase
  if (R.offre) txt += "\n\n🎁 " + R.offre;
  txt += "\n\n" + AGENT_FIN[(h >>> 3) % AGENT_FIN.length] + "\n" + AGENT_STOP;
  return txt.replace(/[ \t]+,/g, ",").replace(/[ \t]{2,}/g, " ").replace(/Bonjour  ?\n/, "Bonjour\n");
}

// ---------- actions ----------
function agentPauseRestante() {
  const t = Number(localStorage.getItem(AGENT_PAUSE_KEY) || 0);
  return Math.max(0, Math.ceil((t - Date.now()) / 1000));
}
function agentEnvoyer(id) {
  if (!messagesDeverrouilles()) { messagesDemanderCode(); return; }
  messagesProlonger();
  if (agentPauseRestante() > 0) return;
  const c = (clients || []).find((x) => String(x.id) === String(id));
  if (!c) return;
  const ta = document.getElementById("agent-msg-" + id);
  const texte = ta ? ta.value : "";
  window.open(waUrlClient("221" + clientPhoneKey(c.phone), texte), "_blank");
  const at = new Date().toISOString();
  noterRelances([{ cle: String(c.id), at, cat: "agent" }, { cle: "pub:" + c.id, at, cat: "agent" }]);
  // pause « humaine » de 45 à 90 s avant le suivant
  const pause = 45 + Math.floor(Math.random() * 46);
  try { localStorage.setItem(AGENT_PAUSE_KEY, String(Date.now() + pause * 1000)); } catch (e) {}
  delete agentEtat.brouillon[id];
  agentEtat.ouvert = null;
  renderAgentJour(true);
  renderRelances();
}
function agentPasser(id) {
  const ids = agentPasses().concat([String(id)]);
  try { localStorage.setItem(AGENT_PASSES_KEY, JSON.stringify({ date: agentAujourdhui(), ids })); } catch (e) {}
  agentEtat.ouvert = null;
  renderAgentJour(true);
}
function agentStop(id, stop = true) {
  const c = (clients || []).find((x) => String(x.id) === String(id));
  if (stop && !confirm(`${c ? c.name : "Ce client"} ne recevra plus aucun message de l'agent ni des relances.\n\nC'est bien ce qu'il ou elle a demandé ?`)) return;
  noterRelances([{ cle: "stop:" + id, at: new Date().toISOString(), cat: stop ? "stop" : "actif" }]);
  agentEtat.ouvert = null;
  renderAgentJour(true);
  renderRelances();
}
function agentChercherStop() {
  const q = (document.getElementById("agent-stop-q").value || "").trim();
  const box = document.getElementById("agent-stop-res");
  if (q.length < 3) { box.innerHTML = ""; return; }
  const qTel = clientPhoneKey(q), qn = sansAccent(q);
  const res = (clients || []).filter((c) => (qTel.length >= 3 && clientPhoneKey(c.phone).includes(qTel)) || sansAccent(c.name).includes(qn)).slice(0, 5);
  box.innerHTML = res.map((c) => `<div class="agent-stop-ligne"><span><strong>${proEscape(c.name)}</strong> <small>${proEscape(c.phone || "")}</small></span>
    ${agentEstStop(c.id) ? `<button type="button" class="secondary-btn small-btn" onclick="agentStop('${proEscape(String(c.id))}', false)">↩️ Réactiver</button>`
      : `<button type="button" class="secondary-btn small-btn" onclick="agentStop('${proEscape(String(c.id))}')">🚫 STOP</button>`}</div>`).join("") || `<small class="help-text">Aucun client trouvé.</small>`;
}
function agentOuvrir(id) { agentEtat.ouvert = String(id); renderAgentJour(true); }

// ---------- affichage ----------
function renderAgentJour(force) {
  const box = document.getElementById("agent-jour");
  if (!box) return;
  if (!messagesDeverrouilles()) {
    clearInterval(agentEtat.timer);
    box.innerHTML = `<div class="agent-verrouille">
      <div><strong>🤖 Agent du jour et messages clients</strong><br><span class="help-text">Protégés par le code. La liste des clients reste accessible.</span></div>
      <button type="button" class="primary-btn" onclick="messagesDemanderCode()">🔓 Déverrouiller</button>
    </div>`;
    return;
  }
  if (!force && box.contains(document.activeElement) && /TEXTAREA|INPUT/.test(document.activeElement.tagName)) return; // ne pas couper la saisie
  const J = agentListeDuJour();
  const R = J.R;
  const nbStop = Object.entries(loadRelances()).filter(([k, v]) => k.startsWith("stop:") && v.cat === "stop").length;
  const fait = J.envoyesAuj.length, total = fait + J.aEnvoyer.length;
  const pct = R.nb ? Math.min(100, Math.round((fait / R.nb) * 100)) : 0;
  const pause = agentPauseRestante();
  const actuel = J.aEnvoyer.find((x) => String(x.c.id) === agentEtat.ouvert) || J.aEnvoyer[0];

  let carte = "";
  if (!J.aEnvoyer.length) {
    carte = `<div class="agent-fini">${fait >= R.nb ? `🎉 Les ${R.nb} messages du jour sont envoyés. Bravo ! L'agent te prépare une nouvelle liste demain.`
      : fait ? `✅ ${fait} message(s) envoyé(s). Plus personne à contacter aujourd'hui sans risque (tout le monde a déjà reçu un message il y a moins de ${R.delai} jours).`
      : `Personne à contacter aujourd'hui : tout le monde a déjà reçu un message il y a moins de ${R.delai} jours.`}</div>`;
  } else {
    const x = actuel, id = String(x.c.id);
    const msg = agentEtat.brouillon[id] != null ? agentEtat.brouillon[id] : agentMessage(x);
    carte = `<div class="agent-carte">
      <div class="agent-qui"><strong>${proEscape(x.c.name)}</strong> <small>${proEscape(x.c.phone)}</small> <span class="seg-badge seg-${x.seg.cle}">${x.seg.ico} ${x.seg.label}</span></div>
      <div class="help-text">Pourquoi : ${proEscape(agentRaison(x))}${x.relanceJours !== null ? ` • dernier message ${joursTexte(x.relanceJours)}` : " • jamais relancé"}</div>
      <textarea id="agent-msg-${proEscape(id)}" rows="9" oninput="agentEtat.brouillon['${proEscape(id)}'] = this.value">${proEscape(msg)}</textarea>
      <div class="help-text" style="margin-top:-4px;">Tu peux modifier le message. Le lien vers bskparfum.com est ajouté à la fin.</div>
      <div class="agent-actions">
        <button type="button" class="primary-btn" id="agent-envoyer" onclick="agentEnvoyer('${proEscape(id)}')" ${pause ? "disabled" : ""}>${pause ? `⏳ Pause : ${pause} s` : "💬 Envoyer sur WhatsApp"}</button>
        <button type="button" class="secondary-btn" onclick="agentPasser('${proEscape(id)}')">⏭️ Passer</button>
        <button type="button" class="secondary-btn" onclick="agentStop('${proEscape(id)}')">🚫 Ne veut plus de messages</button>
      </div>
      ${pause ? `<p class="help-text agent-pause">⏳ Petite pause avant le message suivant : WhatsApp surveille les comptes qui envoient trop vite.</p>` : ""}
    </div>`;
  }

  const liste = J.envoyesAuj.map((x) => `<li class="fait">✅ ${proEscape(x.c.name)} <small>${proEscape(x.seg.label)}</small></li>`).join("") +
    J.aEnvoyer.map((x) => `<li class="${x === actuel ? "actuel" : ""}"><button type="button" class="link-btn agent-nom" onclick="agentOuvrir('${proEscape(String(x.c.id))}')">${x === actuel ? "👉 " : ""}${proEscape(x.c.name)}</button> <small>${proEscape(x.seg.ico + " " + x.seg.label)}</small></li>`).join("");

  box.innerHTML = `
    <div class="agent-tete">
      <h3>🤖 Agent du jour : ${R.nb} messages « nouveautés » <button type="button" class="secondary-btn small-btn agent-verrou-btn" onclick="messagesVerrouiller()" title="Verrouiller l'agent et les messages">🔒 Verrouiller</button></h3>
      <div class="agent-progress"><div style="width:${pct}%"></div></div>
      <div class="help-text">${fait} / ${R.nb} envoyés aujourd'hui${J.aEnvoyer.length ? ` • ${J.aEnvoyer.length} à envoyer` : ""} • ${J.candidats} client(s) peuvent recevoir un message${nbStop ? ` • 🚫 ${nbStop} STOP` : ""}</div>
    </div>
    ${!R.nouveautes ? `<p class="agent-alerte">✏️ Écris tes nouveautés dans « ⚙️ Réglages de l'agent » pour des messages plus précis (sinon : « de nouveaux parfums et brumes »).</p>` : ""}
    <div class="agent-grille">
      ${carte}
      <div class="agent-liste"><strong>Liste du jour (${total})</strong><ol>${liste || "<li>—</li>"}</ol></div>
    </div>
    <details class="agent-reglages">
      <summary>⚙️ Réglages de l'agent</summary>
      <label>🆕 Nouveautés à annoncer<input type="text" id="agent-nouveautes" maxlength="200" value="${proEscape(R.nouveautes)}" placeholder="ex : la brume Vanille Coco et le parfum Oud Royal viennent d'arriver"></label>
      <label>🎁 Offre (facultatif)<input type="text" id="agent-offre" maxlength="150" value="${proEscape(R.offre)}" placeholder="ex : -10 % sur les brumes jusqu'à dimanche"></label>
      <div class="agent-deux">
        <label>Messages par jour<input type="number" id="agent-nb" min="5" max="${AGENT_MAX_PAR_JOUR}" value="${R.nb}"></label>
        <label>Pas 2 messages au même client avant (jours)<input type="number" id="agent-delai" min="7" max="90" value="${R.delai}"></label>
      </div>
      <button type="button" class="primary-btn small-btn" onclick="agentSauverReglages()">Enregistrer</button> <span id="agent-reglages-ok" class="text-pos"></span>
      <div class="agent-stop">
        <strong>🚫 Un client a répondu STOP ?</strong>
        <input type="text" id="agent-stop-q" placeholder="Son nom ou son numéro" oninput="agentChercherStop()">
        <div id="agent-stop-res"></div>
      </div>
    </details>
    <details class="agent-conseils">
      <summary>🛡️ Comment l'agent protège ton compte WhatsApp</summary>
      <ul>
        <li><strong>Peu de messages par jour</strong> : 20 par défaut, 50 au maximum. Si ton compte WhatsApp Business est récent, reste à 15-20 les premières semaines.</li>
        <li><strong>Jamais deux fois la même personne</strong> en moins de ${R.delai} jours (relances, anniversaire et agent comptés ensemble), et rien à qui vient d'acheter.</li>
        <li><strong>Surtout des clients qui te connaissent</strong> : ceux qui ont déjà acheté passent d'abord ; les « jamais acheté » sont limités à 20 % de la liste.</li>
        <li><strong>Des messages tous différents</strong> : plusieurs versions, le prénom et le produit préféré. WhatsApp repère les textes identiques envoyés en masse.</li>
        <li><strong>Une pause de 45 à 90 s</strong> entre deux messages, comme une vraie personne.</li>
        <li><strong>« Réponds STOP »</strong> : une personne qui peut dire stop ne te signale pas. Note les STOP ici : l'agent et les relances ne leur écrivent plus.</li>
        <li><strong>Réponds vite</strong> aux clients qui répondent : un compte avec beaucoup de conversations est bien vu par WhatsApp.</li>
        <li>Si WhatsApp t'affiche un avertissement, arrête l'agent quelques jours puis reprends avec moins de messages.</li>
      </ul>
    </details>`;

  clearInterval(agentEtat.timer);
  if (pause) agentEtat.timer = setInterval(() => {
    const p = agentPauseRestante();
    const b = document.getElementById("agent-envoyer");
    if (!b) { clearInterval(agentEtat.timer); return; }
    if (p <= 0) { clearInterval(agentEtat.timer); renderAgentJour(true); return; }
    b.textContent = `⏳ Pause : ${p} s`;
  }, 1000);
}
