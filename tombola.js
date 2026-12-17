// =====================================================================
// ================== 🎟️ TOMBOLA (Pro, 03/12) ==================
// =====================================================================
// • Pro → « 🎟️ Tombola » : créer une tombola (lot, date du tirage, règle), suivre les tickets, tirer au sort.
// • Caisse : chaque achat qui respecte la règle reçoit un (ou plusieurs) numéro(s), imprimé(s) à la suite du ticket de caisse.
// • Les numéros sont donnés par Google Sheets (feuille « Tombola_Tickets », actions tombola_… de Code.gs) :
//   numéros qui se suivent, jamais deux fois le même, même avec plusieurs appareils.
// • Sans internet : la demande attend sur l'appareil et repart toute seule ; le ticket tombola se réimprime depuis Pro.

const TOMBOLA_CACHE_KEY = "bsk_tombola";
const TOMBOLA_ATTENTE_KEY = "bsk_tombola_attente";
const TOMBOLA_VENTES_KEY = "bsk_tombola_ventes"; // { idVente: { tombola, numeros } }

const tomb = {
  config: { tombolas: [] },
  tickets: [],
  serveur: "?", // ok | absent | offline
  enCours: {}, // idVente → promesse de numéros
  edition: null, // id de la tombola modifiée (null = nouvelle)
  prevenir: false, // panneau « Inviter les participants » ouvert
  recherche: ""
};

function tombolaLireLocal() {
  try {
    const c = JSON.parse(localStorage.getItem(TOMBOLA_CACHE_KEY) || "null");
    if (c && c.config && Array.isArray(c.config.tombolas)) { tomb.config = c.config; tomb.tickets = c.tickets || []; }
  } catch (e) {}
}
function tombolaEcrireLocal() {
  try { localStorage.setItem(TOMBOLA_CACHE_KEY, JSON.stringify({ config: tomb.config, tickets: tomb.tickets.slice(-3000) })); } catch (e) {}
}
const tombolaLireJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") || d; } catch (e) { return d; } };
const tombolaEcrireJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

const tombolaActive = () => tomb.config.tombolas.find((t) => t.actif) || null;
// ✅ date de fin dépassée : plus de nouveau ticket (la tombola reste « en cours » pour le tirage)
const tombolaFinie = (t) => !!(t && t.dateFin && todayLocalStr() > t.dateFin);
const tombolaParId = (id) => tomb.config.tombolas.find((t) => String(t.id) === String(id)) || null;
const tombolaNum = (n) => String(n).padStart(4, "0");
const tombolaDateFr = (ymd) => { if (!ymd) return ""; const d = new Date(ymd + "T12:00:00"); return isNaN(d.getTime()) ? ymd : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }); };

function tombolaApi(action, payload) { return stockJsonp(action, payload, 20000); }

async function tombolaCharger() {
  try {
    const r = await tombolaApi("tombola_get", null);
    if (r && r.ok) {
      tomb.serveur = "ok";
      tomb.config = r.config && Array.isArray(r.config.tombolas) ? r.config : { tombolas: [] };
      tomb.tickets = r.tickets || [];
      tombolaEcrireLocal();
    } else if (r && /unknown action/i.test(r.error || "")) tomb.serveur = "absent";
  } catch (e) {
    tomb.serveur = "offline";
  }
  tombolaBandeau();
  tombolaRendreSiVisible();
}

// ---------- ✅ 17/12 : tickets reportés ----------
// Un ticket participe à TOUS les tirages pendant 1 mois après l'achat, même après la clôture de sa tombola
// (tirages chaque semaine : un client qui n'a pas gagné reste dans l'urne de la tombola suivante).
// Exclus : tickets annulés, tickets déjà gagnants (dans n'importe quelle tombola), tickets de plus d'un mois.
const TOMBOLA_REPORT_MOIS = 1;
function tombolaFinValidite(x) {
  const d = new Date(x && x.date);
  if (isNaN(d.getTime())) return null;
  const f = new Date(d.getTime());
  f.setMonth(f.getMonth() + TOMBOLA_REPORT_MOIS);
  return f;
}
// clé unique d'un ticket : tombola + numéro (les numéros recommencent à 0001 à chaque tombola)
const tombolaCle = (tombolaId, numero) => String(tombolaId) + ":" + Number(numero);
function tombolaClesGagnantes() {
  const S = new Set();
  tomb.config.tombolas.forEach((t) => (t.gagnants || []).forEach((g) => S.add(tombolaCle(g.tombola || t.id, g.numero))));
  return S;
}
// tickets d'autres tombolas encore valables (moins d'un mois), pas annulés, pas gagnants
function tombolaReportes(t, quand) {
  const ref = quand || new Date();
  const gagnes = tombolaClesGagnantes();
  return tomb.tickets.filter((x) => {
    if (!t || x.tombola === t.id || x.annule) return false;
    if (gagnes.has(tombolaCle(x.tombola, x.numero))) return false;
    const fin = tombolaFinValidite(x);
    return fin && fin >= ref && new Date(x.date) <= ref;
  });
}
// ✅ 17/12 : les numéros continuent d'une tombola à l'autre (Code.gs) : un numéro = un seul ticket.
// Seules les anciennes tombolas (avant ce changement) recommençaient à 0001 : pour ces numéros en double,
// on ajoute le nom de la tombola (« 0005 (Tombola de Noël) »).
function tombolaNumerosDoubles() {
  const par = new Map();
  tomb.tickets.forEach((x) => { const n = Number(x.numero); if (!par.has(n)) par.set(n, new Set()); par.get(n).add(String(x.tombola)); });
  return new Set([...par].filter(([, s]) => s.size > 1).map(([n]) => n));
}
function tombolaEtiquette(x, t) {
  if (!t || x.tombola === t.id || !tombolaNumerosDoubles().has(Number(x.numero))) return tombolaNum(x.numero);
  const o = tombolaParId(x.tombola);
  return `${tombolaNum(x.numero)} (${o ? o.nom : "tombola précédente"})`;
}

// ---------- règle : combien de tickets pour un achat ----------
function tombolaNbTickets(t, montant) {
  if (!t) return 0;
  const m = Number(montant) || 0;
  const min = Number(t.min) || 0;
  if (m <= 0 || m < min) return 0;
  if (t.mode === "tranche") {
    const tr = Number(t.tranche) || 0;
    if (tr <= 0) return 1;
    return Math.max(0, Math.min(Number(t.max) || 10, Math.floor(m / tr)));
  }
  return 1;
}
function tombolaRegleTexte(t) {
  if (!t) return "";
  if (t.mode === "tranche") return `1 ticket par tranche de ${fmt(t.tranche)} F d'achat${Number(t.max) ? ` (${t.max} max. par achat)` : ""}`;
  return Number(t.min) ? `1 ticket pour tout achat à partir de ${fmt(t.min)} F` : "1 ticket pour chaque achat";
}

// ---------- attribution des numéros ----------
async function tombolaAttribuer(dem) {
  try {
    const r = await tombolaApi("tombola_attribuer", dem);
    if (r && r.ok) {
      const ventes = tombolaLireJson(TOMBOLA_VENTES_KEY, {});
      ventes[dem.vente] = { tombola: dem.tombola, numeros: r.numeros };
      tombolaEcrireJson(TOMBOLA_VENTES_KEY, ventes);
      r.numeros.forEach((n) => {
        const ex = tomb.tickets.find((x) => x.tombola === dem.tombola && x.numero === n);
        if (ex) ex.annule = false;
        else {
          tomb.tickets.push({ numero: n, tombola: dem.tombola, date: dem.date, vente: dem.vente, montant: dem.montant, client: dem.client, tel: dem.tel });
        }
      });
      tombolaEcrireLocal();
      tombolaRetirerAttente(dem.vente);
      tombolaRendreSiVisible();
      return r.numeros;
    }
    // refus du serveur (tombola terminée…) : on n'insiste pas
    tombolaRetirerAttente(dem.vente);
    if (r && r.error) console.warn("Tombola :", r.error);
    return null;
  } catch (e) {
    // pas d'internet : on garde la demande, elle repartira toute seule
    const file = tombolaLireJson(TOMBOLA_ATTENTE_KEY, []);
    if (!file.some((x) => x.vente === dem.vente)) { file.push(dem); tombolaEcrireJson(TOMBOLA_ATTENTE_KEY, file); }
    tombolaRendreSiVisible();
    return null;
  }
}
function tombolaRetirerAttente(vente) {
  const file = tombolaLireJson(TOMBOLA_ATTENTE_KEY, []);
  const f2 = file.filter((x) => x.vente !== vente);
  if (f2.length !== file.length) tombolaEcrireJson(TOMBOLA_ATTENTE_KEY, f2);
}
let tombolaRenvoiEnCours = false;
async function tombolaRenvoyerAttente() {
  if (tombolaRenvoiEnCours) return;
  const file = tombolaLireJson(TOMBOLA_ATTENTE_KEY, []);
  if (!file.length) return;
  tombolaRenvoiEnCours = true;
  try { for (const dem of file) { const r = await tombolaAttribuer(dem); if (r === null && tombolaLireJson(TOMBOLA_ATTENTE_KEY, []).some((x) => x.vente === dem.vente)) break; } }
  finally { tombolaRenvoiEnCours = false; }
}

// appelée par la caisse juste après une vente → nombre de tickets (0 si pas de tombola)
function tombolaApresVente(sale) {
  const t = tombolaActive();
  if (!t || tombolaFinie(t) || !sale || isRefundSale(sale)) return 0;
  if (sale.wholesale && !t.gros) return 0; // ventes en gros exclues
  const nb = tombolaNbTickets(t, sale.total);
  if (!nb) return 0;
  const client = sale.clientName || "";
  const dem = { tombola: t.id, vente: String(sale.id), nb, montant: Number(sale.total) || 0, client, tel: sale.clientPhone || "", date: sale.date };
  tomb.enCours[dem.vente] = tombolaAttribuer(dem).finally(() => { setTimeout(() => delete tomb.enCours[dem.vente], 60000); });
  return nb;
}

// ---------- ✅ 04/12 : commandes en livraison ----------
// Le numéro est donné dès l'enregistrement de la commande et imprimé avec le bon de livraison.
// Commande annulée / retournée / supprimée → ticket annulé (ne participe plus au tirage).
// Commande « Déjà payé en boutique » : le client a déjà eu son ticket avec la vente en caisse.
function tombolaCommandeEligible(c) {
  const t = tombolaActive();
  if (!t || tombolaFinie(t) || !c || !c["ID"]) return 0;
  if (["Annulée", "Retournée"].includes(c["Statut"])) return 0;
  if (/payé en boutique/i.test(String(c["Paiement"] || ""))) return 0;
  return tombolaNbTickets(t, Number(c["Sous-total"]) || 0);
}
function tombolaApresCommande(c) {
  const nb = tombolaCommandeEligible(c);
  if (!nb) return null;
  const t = tombolaActive();
  const dem = { tombola: t.id, vente: String(c["ID"]), nb, montant: Number(c["Sous-total"]) || 0, client: c["Client"] || "", tel: c["Téléphone"] || "", date: new Date().toISOString() };
  const p = tombolaAttribuer(dem);
  tomb.enCours[dem.vente] = p.finally(() => { setTimeout(() => delete tomb.enCours[dem.vente], 60000); });
  return p;
}
const tombolaDeCommande = (c) => (c ? tombolaDeVente({ id: c["ID"], clientName: c["Client"] || "" }) : null);

const TOMBOLA_ANNUL_KEY = "bsk_tombola_annulations";
async function tombolaAnnulerVente(vente) {
  vente = String(vente);
  // tout de suite sur cet appareil
  tomb.tickets.forEach((x) => { if (x.vente === vente) x.annule = true; });
  const carte = tombolaLireJson(TOMBOLA_VENTES_KEY, {});
  if (carte[vente]) { delete carte[vente]; tombolaEcrireJson(TOMBOLA_VENTES_KEY, carte); }
  tombolaRetirerAttente(vente);
  tombolaEcrireLocal();
  try {
    const r = await tombolaApi("tombola_annuler", { vente });
    if (!r || !r.ok) throw new Error((r && r.error) || "erreur");
    const L = tombolaLireJson(TOMBOLA_ANNUL_KEY, []).filter((v) => v !== vente);
    tombolaEcrireJson(TOMBOLA_ANNUL_KEY, L);
    tombolaRendreSiVisible();
    return r.numeros || [];
  } catch (e) {
    const L = tombolaLireJson(TOMBOLA_ANNUL_KEY, []);
    if (!L.includes(vente)) { L.push(vente); tombolaEcrireJson(TOMBOLA_ANNUL_KEY, L); } // renvoyé plus tard
    return null;
  }
}
async function tombolaRenvoyerAnnulations() {
  for (const v of tombolaLireJson(TOMBOLA_ANNUL_KEY, [])) { if ((await tombolaAnnulerVente(v)) === null) break; }
}

// numéros d'une vente (pour imprimer / réimprimer)
function tombolaDeVente(sale) {
  if (!sale) return null;
  // ✅ vente rechargée depuis Google Sheets : l'identifiant de l'app est dans saleId
  const ids = [sale.saleId, sale.id].filter((x) => x !== undefined && x !== null && x !== "").map(String);
  const carte = tombolaLireJson(TOMBOLA_VENTES_KEY, {});
  const annules = new Set(tomb.tickets.filter((x) => x.annule && ids.includes(String(x.vente))).map((x) => x.numero));
  const loc = ids.map((i) => carte[i]).find(Boolean);
  let tId = loc && loc.tombola, numeros = loc && loc.numeros && loc.numeros.filter((n) => !annules.has(n));
  if (!numeros || !numeros.length) {
    const L = tomb.tickets.filter((x) => ids.includes(String(x.vente)) && !x.annule);
    if (L.length) { tId = L[0].tombola; numeros = L.map((x) => x.numero).sort((a, b) => a - b); }
  }
  if (!numeros || !numeros.length) return null;
  const t = tombolaParId(tId);
  if (!t) return null;
  return { nom: t.nom, lot: t.lot, tirage: t.tirage, dateFin: t.dateFin, numeros, client: sale.clientName || "" };
}

// attend (au plus 6 s) les numéros d'une vente qui vient d'être faite
async function tombolaAttendre(sale) {
  const p = sale && tomb.enCours[String(sale.id)];
  if (!p) return;
  await Promise.race([p, new Promise((r) => setTimeout(r, 6000))]);
}

// ---------- impression ----------
// partie « tombola » imprimée à la suite du ticket (HTML du ticket)
function tombolaTicketHtml(o) {
  const esc = (v) => proEscape(v);
  return `<div class="tb-coupe">✂ - - - - - - - - - - - - - - - - - -</div>
    <div class="tb">
      <div class="tb-titre">🎟️ TOMBOLA ${esc(BOUTIQUE.nom)}</div>
      ${o.nom ? `<div class="small">${esc(o.nom)}</div>` : ""}
      ${o.lot ? `<div class="tb-lot">À gagner : ${esc(o.lot)}</div>` : ""}
      ${o.numeros.map((n) => `<div class="tb-num">N° ${tombolaNum(n)}</div>`).join("")}
      ${o.dateFin ? `<div class="tb-fin">⏳ Fin de la tombola : ${esc(tombolaDateFr(o.dateFin))}</div>` : ""}
      ${o.tirage ? `<div class="small">Tirage au sort le <strong>${esc(tombolaDateFr(o.tirage))}</strong></div>` : ""}
      ${o.client ? `<div class="small">Client : ${esc(o.client)}</div>` : ""}
      <div class="small" style="margin-top:4px;">Ce ticket participe à tous nos tirages pendant 1 mois après l'achat.</div>
      <div class="small" style="margin-top:4px;">Gardez ce ticket : il sera demandé pour récupérer le lot.</div>
    </div>`;
}
// même chose pour la POS-80 (ESC/POS)
function tombolaTicketPos(t, o, r) {
  t.avance(3);
  if (r && r.coupe) t.raw(0x1D, 0x56, 0x42, 0x03); else t.centre("- - - - - - - - - - - - - - - -");
  t.align("center").gras(true).taille(2, 2).ligne("TOMBOLA " + BOUTIQUE.nom).taille(1, 1).gras(false);
  if (o.nom) t.centre(o.nom);
  if (o.lot) t.centre("A gagner : " + o.lot, { gras: true });
  t.ligne("");
  o.numeros.forEach((n) => { t.align("center").gras(true).taille(2, 2).ligne("N° " + tombolaNum(n)).taille(1, 1).gras(false); });
  t.ligne("");
  if (o.dateFin) t.centre("Fin de la tombola : " + tombolaDateFr(o.dateFin), { gras: true });
  if (o.tirage) t.centre("Tirage au sort le " + tombolaDateFr(o.tirage));
  if (o.client) t.centre("Client : " + o.client);
  t.centre("Ce ticket participe a tous nos tirages pendant 1 mois apres l'achat.");
  t.centre("Gardez ce ticket : il sera demandé pour récupérer le lot.");
  t.align("left");
}

// ticket tombola seul (ticket donné à la main, ou réimpression)
function tombolaImprimerSeul(o) {
  openTicketWindow(buildTicketHtml({ seulementTombola: true, titre: "TICKET TOMBOLA", date: new Date().toISOString(), tombola: o }));
}

// ---------- bandeau dans la caisse ----------
function tombolaBandeau() {
  const el = document.getElementById("tombola-bandeau");
  if (!el) return;
  const t = tombolaActive();
  if (!t) { el.classList.add("hidden"); el.innerHTML = ""; return; }
  el.classList.remove("hidden");
  if (tombolaFinie(t)) { el.innerHTML = `🎟️ La tombola « ${proEscape(t.nom)} » est finie depuis le ${proEscape(tombolaDateFr(t.dateFin))} : plus de nouveaux tickets.${t.tirage ? ` Tirage le ${proEscape(tombolaDateFr(t.tirage))}.` : ""}`; return; }
  el.innerHTML = `🎟️ <strong>Tombola en cours</strong>${t.dateFin ? ` jusqu'au <strong>${proEscape(tombolaDateFr(t.dateFin))}</strong>` : ""}${t.lot ? ` • à gagner : <strong>${proEscape(t.lot)}</strong>` : ""} • ${proEscape(tombolaRegleTexte(t))}${t.tirage ? ` • tirage le ${proEscape(tombolaDateFr(t.tirage))}` : ""}. <em>Pense à imprimer le ticket : le numéro est à la suite.</em>`;
}

// =====================================================================
// Pro → 🎟️ Tombola
// =====================================================================
function tombolaRendreSiVisible() {
  if (!document.getElementById("view-tombola")?.classList.contains("hidden") && isProUnlocked()) renderTombolaView();
  // ✅ onglet Ventes ouvert : affiche les boutons « 🎟️ Tombola » dès que les numéros sont connus
  if (!document.getElementById("view-ventes")?.classList.contains("hidden") && typeof updateSalesViewForSelectedDate === "function") updateSalesViewForSelectedDate();
  if (!document.getElementById("view-livraisons")?.classList.contains("hidden") && typeof livRendreListe === "function") livRendreListe();
}

function renderTombolaView() {
  const box = document.getElementById("tombola-content");
  if (!box || !isProUnlocked()) return;
  const t = tombolaActive();
  const attente = tombolaLireJson(TOMBOLA_ATTENTE_KEY, []);
  const esc = proEscape;
  const statut = tomb.serveur === "absent"
    ? `<p class="pro-error">⚠️ Le script Google (Code.gs) n'a pas encore la tombola : remplace Code.gs puis « Nouvelle version ».</p>`
    : tomb.serveur === "offline" ? `<p class="pro-error">📴 Pas de connexion à Google Sheets : affichage de la dernière copie.</p>` : "";

  let actuelle = "";
  if (t) {
    const tousT = tomb.tickets.filter((x) => x.tombola === t.id);
    const T = tousT.filter((x) => !x.annule);
    const nbAnnules = tousT.length - T.length;
    const reportes = tombolaReportes(t);
    const clientsUniques = new Set(T.concat(reportes).map((x) => x.tel || x.client || x.tombola + x.vente)).size;
    const q = tomb.recherche.trim().toLowerCase();
    const liste = tousT.filter((x) => !q || tombolaNum(x.numero).includes(q.replace(/^n°?\s*/, "")) || String(x.client).toLowerCase().includes(q) || String(x.tel).includes(q))
      .sort((a, b) => b.numero - a.numero);
    const gagnants = t.gagnants || [];
    actuelle = `
      <div class="payment-section">
        <h3 style="margin-top:0;">🎟️ ${esc(t.nom || "Tombola")} <span class="badge-ok" style="font-size:12px;">en cours</span></h3>
        ${tombolaFinie(t) ? `<p class="pro-error" style="margin:4px 0;">⏳ Date de fin passée (${esc(tombolaDateFr(t.dateFin))}) : plus aucun ticket n'est donné. Fais le tirage puis « Terminer la tombola ».</p>` : ""}
        <p style="margin:4px 0;">🎁 À gagner : <strong>${esc(t.lot || "—")}</strong>${t.dateFin ? ` • ⏳ fin le <strong>${esc(tombolaDateFr(t.dateFin))}</strong>` : ""}${t.tirage ? ` • 🎲 tirage le <strong>${esc(tombolaDateFr(t.tirage))}</strong>` : ""}</p>
        <p class="help-text" style="margin:0 0 8px;">Règle : ${esc(tombolaRegleTexte(t))}${t.gros ? "" : " (hors ventes en gros)"} • depuis le ${esc(fmtDateFr(t.debut || ""))}</p>
        <div class="dashboard-summary">
          <div class="card"><div class="label">Tickets valables</div><div class="value">${T.length}</div>${nbAnnules ? `<div class="sub">+ ${nbAnnules} annulé(s) (commandes annulées)</div>` : ""}</div>
          <div class="card"><div class="label">Tickets reportés</div><div class="value">${reportes.length}</div><div class="sub">tombolas précédentes, moins d'un mois</div></div>
          <div class="card"><div class="label">Dans l'urne</div><div class="value">${T.length + reportes.length}</div><div class="sub">${clientsUniques} participant(s)</div></div>
          <div class="card"><div class="label">Dernier numéro</div><div class="value">${T.length ? tombolaNum(Math.max(...T.map((x) => x.numero))) : "—"}</div></div>
          <div class="card"><div class="label">Gagnants tirés</div><div class="value">${gagnants.length}</div></div>
        </div>
        <div class="cash-actions" style="margin-top:10px;">
          <button class="primary-btn" onclick="tombolaTirage()">🎲 Tirage au sort</button>
          <button class="secondary-btn" onclick="tombolaPrevenirOuvrir()">📣 Inviter les participants au tirage</button>
          <button class="secondary-btn" onclick="tombolaDonnerManuel()">🎟️ Donner un ticket (sans vente en caisse)</button>
          <button class="secondary-btn" onclick="tombolaModifier('${esc(t.id)}')">✏️ Modifier</button>
          <button class="secondary-btn" onclick="tombolaTerminer('${esc(t.id)}')">⏹️ Terminer la tombola</button>
        </div>
        ${gagnants.length ? `<h4 style="margin:12px 0 4px;">🏆 Gagnants</h4><div class="table-wrapper"><table><tbody>${gagnants.map((g) => `<tr><td><strong>N° ${esc(tombolaEtiquette({ numero: g.numero, tombola: g.tombola || t.id }, t))}</strong></td><td>${esc(g.client || "—")}</td><td>${esc(g.tel || "")}</td><td>${esc(g.lot || "")}</td><td><small>${esc(new Date(g.date).toLocaleString("fr-FR"))}</small></td></tr>`).join("")}</tbody></table></div>` : ""}
      </div>
      ${tomb.prevenir ? tombolaPrevenirHtml(t) : ""}
      ${attente.length ? `<div class="payment-section" style="margin-top:12px;border-color:#f59e0b;">
        <h4 style="margin-top:0;">⏳ ${attente.length} achat(s) attendent leur numéro (pas d'internet au moment de la vente)</h4>
        <p class="help-text">Ils seront envoyés automatiquement. Ensuite, réimprime leur ticket tombola ci-dessous (🖨️).</p>
        <button class="secondary-btn small-btn" onclick="tombolaRenvoyerAttente().then(renderTombolaView)">🔄 Réessayer maintenant</button>
      </div>` : ""}
      <div class="payment-section" style="margin-top:12px;">
        <h4 style="margin-top:0;">📋 Tickets distribués</h4>
        <input type="search" id="tombola-recherche" placeholder="Chercher un numéro, un nom ou un téléphone…" value="${esc(tomb.recherche)}" oninput="tomb.recherche=this.value;renderTombolaView();document.getElementById('tombola-recherche').focus();" style="width:100%;margin-bottom:8px;" />
        ${liste.length ? `<div class="table-wrapper"><table><thead><tr><th>N°</th><th>Date</th><th>Client</th><th>Achat</th><th></th></tr></thead><tbody>
          ${liste.slice(0, 100).map((x) => `<tr>
            <td data-label="N°"><strong style="${x.annule ? "text-decoration:line-through;color:#9ca3af;" : ""}">${tombolaNum(x.numero)}</strong>${x.annule ? ` <small class="text-neg">annulé</small>` : ""}${gagnants.some((g) => (g.tombola || t.id) === t.id && g.numero === x.numero) ? " 🏆" : ""}${/^CMD-/.test(x.vente) ? `<br><small>🛵 ${esc(x.vente)}</small>` : ""}</td>
            <td data-label="Date">${esc(x.date ? new Date(x.date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "")}</td>
            <td data-label="Client">${esc(x.client || "—")}${x.tel ? `<br><small>${esc(x.tel)}</small>` : ""}</td>
            <td data-label="Achat">${x.montant ? fmt(x.montant) + " F" : "—"}</td>
            <td>${x.annule ? "" : `<button class="secondary-btn small-btn" onclick="tombolaReimprimer(${Number(x.numero)})">🖨️</button>`}</td>
          </tr>`).join("")}
        </tbody></table></div>${liste.length > 100 ? `<p class="help-text">100 premiers affichés sur ${liste.length} : utilise la recherche.</p>` : ""}`
        : `<div class="task-empty">${q ? "Aucun ticket trouvé." : "Aucun ticket pour l'instant : les numéros sont donnés à chaque vente en caisse."}</div>`}
      </div>
      ${reportes.length ? `<details class="payment-section" style="margin-top:12px;">
        <summary><strong>🔁 ${reportes.length} ticket(s) reporté(s) des tombolas précédentes</strong> <small class="help-text">(participent encore au tirage)</small></summary>
        <p class="help-text">Un ticket participe à tous les tirages pendant 1 mois après l'achat, tant qu'il n'a pas gagné.</p>
        <div class="table-wrapper"><table><thead><tr><th>N°</th><th>Client</th><th>Acheté le</th><th>Participe jusqu'au</th></tr></thead><tbody>
          ${reportes.slice().sort((a, b) => tombolaFinValidite(a) - tombolaFinValidite(b)).slice(0, 200).map((x) => `<tr>
            <td data-label="N°"><strong>${esc(tombolaEtiquette(x, t))}</strong></td>
            <td data-label="Client">${esc(x.client || "—")}${x.tel ? `<br><small>${esc(x.tel)}</small>` : ""}</td>
            <td data-label="Acheté le">${esc(new Date(x.date).toLocaleDateString("fr-FR"))}</td>
            <td data-label="Jusqu'au">${esc(tombolaFinValidite(x).toLocaleDateString("fr-FR"))}</td></tr>`).join("")}
        </tbody></table></div></details>` : ""}`;
  }

  const anciennes = tomb.config.tombolas.filter((x) => !x.actif).slice().reverse();
  box.innerHTML = `
    ${statut}
    ${actuelle || `<div class="payment-section"><h3 style="margin-top:0;">Aucune tombola en cours</h3>
      <p class="help-text">Crée une tombola : chaque client qui achète en boutique reçoit un numéro imprimé à la suite de son ticket de caisse. Au moment voulu, fais le tirage au sort ici.</p></div>`}
    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">${tomb.edition ? "✏️ Modifier la tombola" : "➕ Nouvelle tombola"}</h3>
      ${t && !tomb.edition ? `<p class="help-text">Une tombola est déjà en cours : termine-la avant d'en lancer une nouvelle.</p>` : tombolaFormulaire()}
    </div>
    ${anciennes.length ? `<div class="payment-section" style="margin-top:12px;"><h3 style="margin-top:0;">📚 Tombolas terminées</h3>
      <div class="table-wrapper"><table><thead><tr><th>Tombola</th><th>Lot</th><th>Tickets</th><th>Gagnant(s)</th></tr></thead><tbody>
      ${anciennes.map((x) => `<tr><td>${esc(x.nom)}<br><small>${esc(fmtDateFr(x.debut || ""))} → ${esc(fmtDateFr(x.fin || x.tirage || ""))}</small></td><td>${esc(x.lot || "")}</td>
        <td>${tomb.tickets.filter((k) => k.tombola === x.id && !k.annule).length}</td>
        <td>${(x.gagnants || []).map((g) => `N° ${esc(tombolaEtiquette({ numero: g.numero, tombola: g.tombola || x.id }, x))} ${esc(g.client || "")} ${esc(g.tel || "")}`).join("<br>") || "—"}</td></tr>`).join("")}
      </tbody></table></div></div>` : ""}`;
}

function tombolaFormulaire() {
  const t = tomb.edition ? tombolaParId(tomb.edition) : null;
  const v = (k, d = "") => proEscape(t && t[k] !== undefined ? t[k] : d);
  const mode = t ? t.mode : "achat";
  return `
    <div class="form-grid">
      <label>Nom de la tombola *<input type="text" id="tb-nom" value="${v("nom", "Grande tombola BSK")}" /></label>
      <label>Lot à gagner *<input type="text" id="tb-lot" value="${v("lot")}" placeholder="Ex : coffret parfum + brume" /></label>
      <label>Fin de la tombola (dernier jour pour avoir un ticket) *<input type="date" id="tb-datefin" value="${v("dateFin")}" /></label>
      <label>Date du tirage<input type="date" id="tb-tirage" value="${v("tirage")}" /></label>
      <label>Règle
        <select id="tb-mode" onchange="document.querySelectorAll('.tb-tranche').forEach((x) => x.classList.toggle('hidden', this.value !== 'tranche'))">
          <option value="achat" ${mode !== "tranche" ? "selected" : ""}>1 ticket par achat</option>
          <option value="tranche" ${mode === "tranche" ? "selected" : ""}>1 ticket par tranche de … F</option>
        </select>
      </label>
      <label>Achat minimum (F)<input type="number" id="tb-min" min="0" value="${v("min", 0)}" /></label>
      <label class="tb-tranche ${mode === "tranche" ? "" : "hidden"}">Tranche (F)<input type="number" id="tb-tranche" min="1" value="${v("tranche", 10000)}" /></label>
      <label class="tb-tranche ${mode === "tranche" ? "" : "hidden"}">Maximum de tickets par achat<input type="number" id="tb-max" min="1" value="${v("max", 10)}" /></label>
    </div>
    <label style="display:flex;gap:6px;align-items:center;margin-top:6px;"><input type="checkbox" id="tb-gros" ${t && t.gros ? "checked" : ""} /> Donner aussi des tickets pour les ventes en gros</label>
    <div class="cash-actions" style="margin-top:10px;">
      <button class="primary-btn" id="tb-btn" onclick="tombolaEnregistrer()">${t ? "💾 Enregistrer" : "🚀 Lancer la tombola"}</button>
      ${t ? `<button class="secondary-btn" onclick="tomb.edition=null;renderTombolaView()">Annuler</button>` : ""}
    </div>`;
}

async function tombolaSauver(config) {
  const r = await tombolaApi("tombola_save", { code: PRO_PASSWORD, config });
  if (!r || !r.ok) throw new Error((r && r.error) || "Enregistrement impossible");
  tomb.config = r.config;
  tombolaEcrireLocal();
  tombolaBandeau();
}

async function tombolaEnregistrer() {
  const $ = (i) => document.getElementById(i);
  const nom = $("tb-nom").value.trim(), lot = $("tb-lot").value.trim();
  if (!nom || !lot) return alert("Indique le nom de la tombola et le lot à gagner.");
  const dateFin = $("tb-datefin").value;
  if (!dateFin) return alert("Indique la date de fin de la tombola.");
  if ($("tb-tirage").value && $("tb-tirage").value < dateFin) return alert("Le tirage doit avoir lieu le jour de la fin ou après.");
  const champs = {
    nom, lot,
    tirage: $("tb-tirage").value || dateFin,
    dateFin,
    mode: $("tb-mode").value,
    min: Math.max(0, Number($("tb-min").value) || 0),
    tranche: Math.max(1, Number($("tb-tranche").value) || 10000),
    max: Math.max(1, Number($("tb-max").value) || 10),
    gros: $("tb-gros").checked
  };
  const btn = $("tb-btn"); if (btn) { btn.disabled = true; btn.textContent = "⏳…"; }
  try {
    await tombolaCharger(); // toujours repartir des réglages les plus récents
    const config = JSON.parse(JSON.stringify(tomb.config));
    if (tomb.edition) {
      Object.assign(config.tombolas.find((x) => x.id === tomb.edition) || {}, champs);
    } else {
      if (config.tombolas.some((x) => x.actif)) throw new Error("Une tombola est déjà en cours.");
      config.tombolas.push({ id: "TB-" + Date.now().toString(36).toUpperCase(), ...champs, debut: todayLocalStr(), actif: true, gagnants: [] });
    }
    await tombolaSauver(config);
    const nouveau = !tomb.edition;
    tomb.edition = null;
    renderTombolaView();
    alert(nouveau ? "✅ Tombola lancée ! Chaque achat en caisse reçoit maintenant son numéro, imprimé à la suite du ticket." : "✅ Tombola modifiée.");
  } catch (e) {
    alert("⚠️ " + e.message);
    renderTombolaView();
  }
}

function tombolaModifier(id) { tomb.edition = id; renderTombolaView(); document.getElementById("tb-nom")?.scrollIntoView({ behavior: "smooth", block: "center" }); }

async function tombolaTerminer(id) {
  if (!confirm("Terminer la tombola ?\n\nPlus aucun numéro ne sera donné. Les tickets et les gagnants restent consultables.\n\nLes tickets qui n'ont pas gagné participeront encore aux tirages des prochaines tombolas pendant 1 mois après leur achat.")) return;
  try {
    await tombolaCharger();
    const config = JSON.parse(JSON.stringify(tomb.config));
    const t = config.tombolas.find((x) => x.id === id);
    if (t) { t.actif = false; t.fin = todayLocalStr(); }
    await tombolaSauver(config);
    renderTombolaView();
  } catch (e) { alert("⚠️ " + e.message); }
}

// ticket donné sans vente en caisse (commande livrée, geste commercial…)
async function tombolaDonnerManuel() {
  const t = tombolaActive();
  if (!t) return;
  if (tombolaFinie(t)) return alert(`La tombola est finie depuis le ${tombolaDateFr(t.dateFin)} : on ne peut plus donner de ticket.`);
  const client = (prompt("Nom du client :", "") || "").trim();
  if (!client) return;
  const tel = (prompt("Téléphone (facultatif) :", "") || "").trim();
  const nb = Math.max(1, Math.min(20, Number(prompt("Nombre de tickets :", "1")) || 1));
  const numeros = await tombolaAttribuer({ tombola: t.id, vente: "MANUEL-" + Date.now(), nb, montant: 0, client, tel, date: new Date().toISOString() });
  if (!numeros) return alert("⚠️ Impossible d'obtenir les numéros (pas d'internet ?). Réessaie dans un instant.");
  renderTombolaView();
  if (confirm(`✅ ${numeros.length > 1 ? "Numéros" : "Numéro"} ${numeros.map(tombolaNum).join(", ")} pour ${client}.\n\nImprimer le ticket tombola ?`)) {
    tombolaImprimerSeul({ nom: t.nom, lot: t.lot, tirage: t.tirage, dateFin: t.dateFin, numeros, client });
  }
}

// ✅ réimprimer le ticket tombola d'une vente (onglet Ventes)
function tombolaReimprimerVente(idVente) {
  const sale = (sales || []).find((s) => String(s.id) === String(idVente));
  const o = tombolaDeVente(sale);
  if (!o) return alert("Pas de ticket de tombola pour cette vente.");
  tombolaImprimerSeul(o);
}

// réimprimer le ticket tombola d'un numéro (avec les autres numéros du même achat)
function tombolaReimprimer(numero) {
  const t = tombolaActive();
  if (!t) return;
  const x = tomb.tickets.find((k) => k.tombola === t.id && k.numero === numero);
  if (!x) return;
  const numeros = tomb.tickets.filter((k) => k.tombola === t.id && k.vente === x.vente && !k.annule).map((k) => k.numero).sort((a, b) => a - b);
  tombolaImprimerSeul({ nom: t.nom, lot: t.lot, tirage: t.tirage, dateFin: t.dateFin, numeros, client: x.client });
}

// =====================================================================
// ---------- 📣 12/12 : inviter les participants au tirage (WhatsApp) ----------
// =====================================================================
// Une ligne par participant (regroupé par numéro de téléphone, tickets annulés exclus).
// Le bouton 💬 ouvre WhatsApp avec l'invitation déjà écrite : il reste à appuyer sur « Envoyer ».
// (WhatsApp ne permet pas à une app d'envoyer seule à tout le monde.)
const TOMBOLA_MSG_KEY = "bsk_tombola_invitation";      // { modele, heure, live }
const TOMBOLA_PREVENUS_KEY = "bsk_tombola_prevenus";   // { idTombola: { cleTel: dateISO } }

const TOMBOLA_MODELE_INVITATION =
"Bonjour {prenom} 👋🏽\n\n" +
"🎉 C'est le grand jour ! Le tirage au sort de la *{tombola}* a lieu *{jour} à {heure}* 🎟️\n\n" +
"🎁 À gagner : *{lot}*\n" +
"🍀 Tes numéros : *{numeros}*\n\n" +
"Tu es invité(e) à venir vivre le tirage avec nous à la boutique *BSK PARFUMERIE* (Grand-Dakar, Garage Casamance) 🛍️\n" +
"Tu ne peux pas te déplacer ? Suis le tirage en direct sur notre live {live} 📲\n\n" +
"Pense à garder ton ticket : il sera demandé pour récupérer le lot.\n" +
"On t'attend ! 🧡\n" +
"— L'équipe BSK";

function tombolaInvitReglages() {
  const r = tombolaLireJson(TOMBOLA_MSG_KEY, {});
  return { modele: r.modele || TOMBOLA_MODELE_INVITATION, heure: r.heure || "20h", live: r.live !== undefined ? r.live : "TikTok" };
}
function tombolaInvitSauver(champ, valeur) {
  const r = tombolaLireJson(TOMBOLA_MSG_KEY, {});
  r[champ] = valeur;
  tombolaEcrireJson(TOMBOLA_MSG_KEY, r);
}
function tombolaInvitRemettre() {
  const r = tombolaLireJson(TOMBOLA_MSG_KEY, {});
  delete r.modele;
  tombolaEcrireJson(TOMBOLA_MSG_KEY, r);
  const ta = document.getElementById("tb-invit-modele");
  if (ta) ta.value = TOMBOLA_MODELE_INVITATION;
}

// clé d'un téléphone (même règle que les fiches clients) et numéro WhatsApp complet
function tombolaCleTel(tel) {
  const d = String(tel || "").replace(/\D/g, "");
  if (d.length < 9) return "";
  return typeof clientPhoneKey === "function" ? clientPhoneKey(tel) : d.slice(-9);
}
function tombolaWaNumero(tel) {
  let d = String(tel || "").replace(/\D/g, "").replace(/^00/, "");
  if (d.length >= 11 && !d.startsWith("221")) return d;   // numéro étranger écrit avec son indicatif (ex. +33…)
  return d.length >= 9 ? "221" + d.slice(-9) : "";
}

// participants de la tombola : avec téléphone (regroupés) / sans téléphone
function tombolaParticipants(t) {
  const avec = new Map(), sans = [];
  // ✅ 17/12 : tickets de la tombola + tickets reportés (moins d'un mois)
  const tickets = tomb.tickets.filter((x) => x.tombola === t.id && !x.annule).concat(tombolaReportes(t));
  tickets.forEach((x) => {
    const k = tombolaCleTel(x.tel);
    if (!k) { sans.push(x); return; }
    if (!avec.has(k)) avec.set(k, { cle: k, tel: x.tel, client: "", numeros: [], tickets: [] });
    const p = avec.get(k);
    p.tickets.push(x);
    if (!p.client && x.client) p.client = x.client;
  });
  const L = [...avec.values()];
  L.forEach((p) => {
    p.tickets.sort((a, b) => (a.tombola === t.id) - (b.tombola === t.id) || String(a.date).localeCompare(String(b.date)) || a.numero - b.numero);
    p.numeros = p.tickets.map((x) => tombolaEtiquette(x, t)); // étiquettes : « 0004 », « 0012 (Tombola de Noël) »
  });
  L.sort((a, b) => String(a.client || "~").localeCompare(String(b.client || "~"), "fr"));
  return { avec: L, sans: sans.sort((a, b) => String(a.tombola).localeCompare(String(b.tombola)) || a.numero - b.numero) };
}

function tombolaPrenom(nom) {
  const p = String(nom || "").trim().split(/\s+/)[0] || "";
  return /^client$/i.test(p) || !/[^\W\d_]/.test(p) ? "" : p;
}
function tombolaJourTirage(t) {
  if (!t.tirage) return "bientôt";
  if (t.tirage === todayLocalStr()) return "ce soir";
  return "le " + tombolaDateFr(t.tirage);
}
// texte de l'invitation pour un participant (p = null : message général, ex. liste de diffusion)
function tombolaInvitTexte(t, p) {
  const r = tombolaInvitReglages();
  const ta = document.getElementById("tb-invit-modele");
  const modele = ta ? ta.value : r.modele;
  const nums = p ? p.numeros.join(", ") : "ceux de tes tickets (valables 1 mois après l'achat)";
  return modele
    .replace(/\{prenom\}/g, p ? tombolaPrenom(p.client) : "")
    .replace(/\{tombola\}/g, t.nom || "tombola BSK")
    .replace(/\{lot\}/g, t.lot || "")
    .replace(/\{numeros\}/g, nums)
    .replace(/\{jour\}/g, tombolaJourTirage(t))
    .replace(/\{heure\}/g, (document.getElementById("tb-invit-heure")?.value || r.heure || "").trim())
    .replace(/\{live\}/g, (document.getElementById("tb-invit-live")?.value ?? r.live ?? "").trim())
    .replace(/[ \t]+,/g, ",").replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n");
}

function tombolaPrevenus(t) { return (tombolaLireJson(TOMBOLA_PREVENUS_KEY, {})[t.id]) || {}; }

async function tombolaPrevenirOuvrir() {
  tomb.prevenir = !tomb.prevenir;
  renderTombolaView();
  if (tomb.prevenir) {
    await tombolaCharger(); // les tickets de tous les appareils
    setTimeout(() => document.getElementById("tb-invit")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }
}

function tombolaInviter(cle) {
  const t = tombolaActive();
  if (!t) return;
  const p = tombolaParticipants(t).avec.find((x) => x.cle === cle);
  if (!p) return;
  const num = tombolaWaNumero(p.tel);
  if (!num) return alert("Numéro de téléphone incomplet.");
  const texte = tombolaInvitTexte(t, p);
  // ✅ 12/12 : lien direct api.whatsapp.com (le lien court wa.me remplaçait certains émojis par des « ? »)
  window.open(`https://api.whatsapp.com/send?phone=${num}&text=${encodeURIComponent(texte)}`, "_blank");
  // copie de secours : si WhatsApp abîme encore le texte, il suffit de le coller
  try { navigator.clipboard && navigator.clipboard.writeText(texte).catch(() => {}); } catch (e) {}
  const tout = tombolaLireJson(TOMBOLA_PREVENUS_KEY, {});
  tout[t.id] = tout[t.id] || {};
  tout[t.id][cle] = new Date().toISOString();
  tombolaEcrireJson(TOMBOLA_PREVENUS_KEY, tout);
  tombolaPrevenirMaj(t);
}

// met à jour la liste et le compteur sans toucher au message en cours d'écriture
function tombolaPrevenirMaj(t) {
  const box = document.getElementById("tb-invit-liste");
  if (box) box.innerHTML = tombolaPrevenirListe(t);
}

async function tombolaCopier(texte, quoi) {
  try { await navigator.clipboard.writeText(texte); alert(`✅ ${quoi} copié${quoi.endsWith("s") ? "s" : ""}.`); }
  catch (e) { prompt(`Copie ${quoi.toLowerCase()} :`, texte); }
}
function tombolaCopierNumeros() {
  const t = tombolaActive();
  if (!t) return;
  const L = tombolaParticipants(t).avec.map((p) => "+" + tombolaWaNumero(p.tel)).filter((x) => x.length > 5);
  if (!L.length) return alert("Aucun numéro de téléphone.");
  tombolaCopier(L.join("\n"), `${L.length} numéros`);
}
function tombolaCopierMessage() {
  const t = tombolaActive();
  if (t) tombolaCopier(tombolaInvitTexte(t, null), "Message");
}

function tombolaPrevenirListe(t) {
  const esc = proEscape;
  const { avec, sans } = tombolaParticipants(t);
  const faits = tombolaPrevenus(t);
  const nbFaits = avec.filter((p) => faits[p.cle]).length;
  return `
    <div class="dashboard-summary" style="margin:8px 0;">
      <div class="card"><div class="label">Participants à inviter</div><div class="value">${avec.length}</div></div>
      <div class="card"><div class="label">Déjà invités</div><div class="value ${nbFaits === avec.length && avec.length ? "text-pos" : ""}">${nbFaits} / ${avec.length}</div></div>
      <div class="card"><div class="label">Tickets sans téléphone</div><div class="value">${sans.length}</div></div>
    </div>
    ${avec.length ? avec.map((p) => {
      const fait = faits[p.cle];
      return `<div class="task ${fait ? "done" : ""}" style="cursor:default;justify-content:space-between;flex-wrap:wrap;">
        <span>
          <span class="task-title" style="text-decoration:none;">${esc(p.client || "Client sans nom")}</span>
          <span class="task-sub"> • ${esc(p.tel)}</span><br>
          <span class="task-sub">🎟️ ${esc(p.numeros.join(", "))}${fait ? ` • ✅ invité(e) le ${esc(new Date(fait).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))}` : ""}</span>
        </span>
        <button class="${fait ? "secondary-btn" : "primary-btn"} small-btn" onclick="tombolaInviter('${esc(p.cle)}')">${fait ? "🔁 Renvoyer" : "💬 Inviter"}</button>
      </div>`;
    }).join("") : `<div class="task-empty">Aucun participant avec un numéro de téléphone pour l'instant.</div>`}
    ${sans.length ? `<details style="margin-top:8px;"><summary class="help-text" style="cursor:pointer;">📵 ${sans.length} ticket(s) sans téléphone (impossible à prévenir par WhatsApp)</summary>
      <p class="help-text">${sans.map((x) => `${esc(tombolaEtiquette(x, t))} ${esc(x.client || "sans nom")}`).join(" • ")}</p></details>` : ""}`;
}

function tombolaPrevenirHtml(t) {
  const r = tombolaInvitReglages();
  const esc = proEscape;
  return `<div class="payment-section" id="tb-invit" style="margin-top:12px;border-color:#ec4899;">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <h3 style="margin:0;">📣 Inviter les participants au tirage</h3>
      <button class="secondary-btn small-btn" onclick="tomb.prevenir=false;renderTombolaView()">✕ Fermer</button>
    </div>
    <p class="help-text">Chaque bouton 💬 ouvre WhatsApp avec l'invitation déjà écrite pour ce client (son prénom et ses numéros) : il ne reste qu'à appuyer sur <strong>Envoyer</strong>. Tirage : <strong>${esc(tombolaJourTirage(t))}</strong>${t.tirage ? ` (${esc(tombolaDateFr(t.tirage))})` : ""}.</p>
    <div class="form-grid">
      <label>Heure du tirage<input type="text" id="tb-invit-heure" value="${esc(r.heure)}" oninput="tombolaInvitSauver('heure', this.value)" placeholder="20h" /></label>
      <label>Où suivre le live<input type="text" id="tb-invit-live" value="${esc(r.live)}" oninput="tombolaInvitSauver('live', this.value)" placeholder="Ex : TikTok @bsk" /></label>
    </div>
    <details style="margin:8px 0;">
      <summary style="cursor:pointer;">✏️ Voir / modifier le message</summary>
      <textarea id="tb-invit-modele" rows="13" style="width:100%;margin-top:6px;padding:8px 10px;border-radius:8px;border:1px solid #d1d5db;font-family:inherit;font-size:14px;" oninput="tombolaInvitSauver('modele', this.value)">${esc(r.modele)}</textarea>
      <p class="help-text">Mots remplacés automatiquement : {prenom} {numeros} {lot} {tombola} {jour} {heure} {live}. Les *étoiles* mettent en gras dans WhatsApp.
        <button class="secondary-btn small-btn" onclick="tombolaInvitRemettre()">↺ Message d'origine</button></p>
    </details>
    <div class="cash-actions">
      <button class="secondary-btn small-btn" onclick="tombolaCopierNumeros()">📋 Copier tous les numéros</button>
      <button class="secondary-btn small-btn" onclick="tombolaCopierMessage()">📋 Copier le message (liste de diffusion)</button>
    </div>
    <div id="tb-invit-liste">${tombolaPrevenirListe(t)}</div>
  </div>`;
}

// ---------- 🎲 tirage au sort ----------
async function tombolaTirage() {
  const t0 = tombolaActive();
  if (!t0) return;
  await tombolaRenvoyerAttente();
  await tombolaCharger(); // tous les tickets, de tous les appareils
  if (tomb.serveur !== "ok" && !confirm("⚠️ Pas de connexion à Google Sheets : le tirage se fera sur les tickets connus de cet appareil, il peut en manquer.\n\nContinuer quand même ?")) return;
  const t = tombolaActive();
  if (tombolaLireJson(TOMBOLA_ATTENTE_KEY, []).length && !confirm("⚠️ Des achats attendent encore leur numéro sur cet appareil : ils ne participeront pas à ce tirage.\n\nContinuer quand même ?")) return;
  // ✅ 17/12 : urne = tickets de la tombola + tickets reportés des tombolas précédentes (moins d'un mois)
  const dejaGagnants = tombolaClesGagnantes();
  const urne = tomb.tickets.filter((x) => x.tombola === t.id && !x.annule && !dejaGagnants.has(tombolaCle(x.tombola, x.numero)))
    .concat(tombolaReportes(t));
  if (!urne.length) return alert("Aucun ticket dans l'urne.");

  document.getElementById("tombola-tirage-modal")?.remove();
  const m = document.createElement("div");
  m.id = "tombola-tirage-modal";
  m.className = "modal";
  m.innerHTML = `<div class="modal-content" style="max-width:460px;text-align:center;">
      <h3 style="margin-top:0;">🎲 Tirage au sort : ${proEscape(t.nom)}</h3>
      <p class="help-text" style="margin:0;">${urne.length} ticket(s) dans l'urne${urne.some((x) => x.tombola !== t.id) ? ` (dont ${urne.filter((x) => x.tombola !== t.id).length} reporté(s) des tombolas précédentes)` : ""} • lot : <strong>${proEscape(t.lot)}</strong></p>
      <div id="tb-roule" style="font-size:64px;font-weight:900;letter-spacing:4px;margin:18px 0 6px;font-variant-numeric:tabular-nums;">----</div>
      <div id="tb-gagnant" style="min-height:48px;"></div>
      <div class="cash-actions" id="tb-tirage-actions" style="justify-content:center;margin-top:10px;"></div>
    </div>`;
  document.body.appendChild(m);

  const roule = m.querySelector("#tb-roule");
  const hasard = (n) => { const a = new Uint32Array(1); (window.crypto || window.msCrypto).getRandomValues(a); return a[0] % n; };
  const gagnant = urne[hasard(urne.length)];
  let i = 0;
  await new Promise((fin) => {
    const it = setInterval(() => {
      roule.textContent = tombolaNum(urne[hasard(urne.length)].numero);
      if (++i > 35) { clearInterval(it); fin(); }
    }, 80);
  });
  roule.textContent = tombolaNum(gagnant.numero);
  roule.style.color = "#ec4899";
  const autre = gagnant.tombola !== t.id ? tombolaParId(gagnant.tombola) : null;
  m.querySelector("#tb-gagnant").innerHTML = `${autre || gagnant.tombola !== t.id ? `<div class="help-text" style="margin:0 0 4px;">🔁 Ticket de la tombola « ${proEscape(autre ? autre.nom : "précédente")} »</div>` : ""}<div style="font-size:18px;">🏆 <strong>${proEscape(gagnant.client || "Client sans nom")}</strong></div>
    <div class="help-text">${gagnant.tel ? "📞 " + proEscape(gagnant.tel) + " • " : ""}${gagnant.date ? "ticket du " + proEscape(new Date(gagnant.date).toLocaleDateString("fr-FR")) : ""}${gagnant.montant ? " • achat de " + fmt(gagnant.montant) + " F" : ""}</div>`;
  const actions = m.querySelector("#tb-tirage-actions");
  actions.innerHTML = `<button class="primary-btn" id="tb-valider">✅ Valider ce gagnant</button>
    <button class="secondary-btn" id="tb-fermer">Fermer sans enregistrer</button>`;
  actions.querySelector("#tb-fermer").onclick = () => m.remove();
  actions.querySelector("#tb-valider").onclick = async () => {
    const lot = (prompt("Lot gagné :", t.lot || "") || t.lot || "").trim();
    try {
      await tombolaCharger();
      const config = JSON.parse(JSON.stringify(tomb.config));
      const tt = config.tombolas.find((x) => x.id === t.id);
      tt.gagnants = tt.gagnants || [];
      if (!tt.gagnants.some((g) => (g.tombola || tt.id) === gagnant.tombola && g.numero === gagnant.numero)) {
        tt.gagnants.push({ numero: gagnant.numero, tombola: gagnant.tombola, client: gagnant.client || "", tel: gagnant.tel || "", lot, date: new Date().toISOString() });
      }
      await tombolaSauver(config);
      m.remove();
      renderTombolaView();
      alert(`🏆 Gagnant enregistré : N° ${tombolaEtiquette(gagnant, t)}${gagnant.client ? " (" + gagnant.client + ")" : ""}.\n\nLe client doit présenter son ticket pour récupérer le lot.`);
    } catch (e) { alert("⚠️ " + e.message); }
  };
}

// ---------- démarrage ----------
tombolaLireLocal();
setTimeout(() => { tombolaBandeau(); tombolaCharger().then(tombolaRenvoyerAttente); }, 1500);
setInterval(() => { tombolaRenvoyerAttente(); tombolaRenvoyerAnnulations(); }, 30000);
setInterval(() => { if (!document.hidden) tombolaCharger(); }, 5 * 60000);
