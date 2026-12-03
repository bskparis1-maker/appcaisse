// =====================================================================
// ================== 📈 STATISTIQUES DE LA BOUTIQUE (Pro, 03/12) ==================
// =====================================================================
// Heures, jours, produits, sources de vente, boutique vs commandes, paiements, clients.
// Lecture seule : tout est calculé à partir des ventes (sales) et des commandes (liv.commandes).

let statsPeriode = "30"; // "7" | "30" | "90" | "mois" | "moisPrec" | "tout"
const statsCharts = {};

const STATS_JOURS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const STATS_COULEURS = ["#ec4899", "#f97316", "#8b5cf6", "#0ea5e9", "#10b981", "#eab308", "#ef4444", "#64748b", "#14b8a6", "#a855f7"];

function statsChoisir(p) { statsPeriode = p; renderStatsView(); }

function statsBornes() {
  const auj = new Date();
  const ymd = (d) => toLocalDateStr(d);
  if (statsPeriode === "mois") return { from: ymd(new Date(auj.getFullYear(), auj.getMonth(), 1)), to: ymd(auj), label: "ce mois" };
  if (statsPeriode === "moisPrec") {
    return { from: ymd(new Date(auj.getFullYear(), auj.getMonth() - 1, 1)), to: ymd(new Date(auj.getFullYear(), auj.getMonth(), 0)), label: "le mois dernier" };
  }
  if (statsPeriode === "tout") return { from: "0000-00-00", to: ymd(auj), label: "depuis le début" };
  const n = Number(statsPeriode) || 30;
  const d = new Date(auj); d.setDate(d.getDate() - (n - 1));
  return { from: ymd(d), to: ymd(auj), label: `les ${n} derniers jours` };
}

// date d'une commande (« 2026-11-28 19:09 ») → Date locale
function statsDateCmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(String(s || ""));
  if (!m) { const d = new Date(s); return isNaN(d.getTime()) ? null : d; }
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0));
}

// toutes les données de la période, prêtes à compter
function statsDonnees() {
  const { from, to } = statsBornes();
  const dansPeriode = (d) => { const k = d && toLocalDateStr(d); return k && k >= from && k <= to; };
  const commandes = (typeof liv !== "undefined" && Array.isArray(liv.commandes)) ? liv.commandes : [];
  const cmdParId = new Map(commandes.map((c) => [String(c["ID"]), c]));

  const ventes = [];
  let rembourse = 0, nbRemb = 0, reglementsCredit = 0;
  (sales || []).forEach((s) => {
    const d = new Date(s.date);
    if (isNaN(d.getTime()) || !dansPeriode(d)) return;
    const total = Number(s.total) || 0;
    if (isRefundSale(s)) { rembourse += -total; nbRemb++; return; }
    const items = (s.items || []).filter((it) => !PRO_NON_PRODUCT_ITEMS.includes(proKey(it.name || "")));
    // règlement d'un crédit : de l'argent, pas une vente de ce jour-là
    if (!items.length && (s.items || []).some((it) => proKey(it.name || "") === "règlement crédit")) { reglementsCredit += total; return; }
    const raison = String(s.discountReason || "");
    const mCmd = /^Livraison (CMD-[\w-]+)/.exec(raison);
    let canal, source;
    if (mCmd) {
      const c = cmdParId.get(mCmd[1]);
      canal = "commande";
      source = (c && c["Source"]) || "Commande (source inconnue)";
    } else if (/^Vente en gros/.test(raison) || s.wholesale) {
      canal = "boutique"; source = "Vente en gros (caisse)";
    } else {
      canal = "boutique"; source = s.liveId ? "Boutique (client du live)" : "Boutique";
    }
    ventes.push({ s, d, total, items, canal, source, paiement: s.paymentMethod || "cash", client: s.clientId || s.clientPhone || "" });
  });

  // commandes PRISES pendant la période (heure de la prise de commande, pas de la livraison)
  const cmdPeriode = commandes.map((c) => ({ c, d: statsDateCmd(c["Créée le"]) })).filter((x) => x.d && dansPeriode(x.d));
  return { ventes, cmdPeriode, rembourse, nbRemb, reglementsCredit };
}

function statsGrouper(liste, cle) {
  const m = new Map();
  liste.forEach((x) => {
    const k = cle(x);
    if (!m.has(k)) m.set(k, { cle: k, n: 0, ca: 0 });
    const o = m.get(k); o.n++; o.ca += x.total;
  });
  return [...m.values()];
}

function statsChart(id, config) {
  const canvas = document.getElementById(id);
  if (!canvas || typeof Chart === "undefined") return;
  if (statsCharts[id]) statsCharts[id].destroy();
  statsCharts[id] = new Chart(canvas, config);
}

function renderStatsView() {
  const box = document.getElementById("stats-content");
  if (!box || !isProUnlocked()) return;
  // commandes à jour (une fois par ouverture)
  if (typeof livCharger === "function" && !statsRenderStatsLivChargé) {
    statsRenderStatsLivChargé = true;
    Promise.resolve(livCharger(true)).then(() => { if (!document.getElementById("view-stats")?.classList.contains("hidden")) renderStatsView(); });
  }
  const B = statsBornes();
  const D = statsDonnees();
  const V = D.ventes;
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const caTot = V.reduce((s, x) => s + x.total, 0);
  const pm = (ca, n) => (n ? Math.round(ca / n) : 0);
  const periodesBtn = [["7", "7 jours"], ["30", "30 jours"], ["90", "90 jours"], ["mois", "Ce mois"], ["moisPrec", "Mois dernier"], ["tout", "Tout"]]
    .map(([k, l]) => `<button type="button" class="${k === statsPeriode ? "primary-btn" : "secondary-btn"} small-btn" onclick="statsChoisir('${k}')">${l}</button>`).join(" ");

  if (!V.length) {
    box.innerHTML = `<div class="stats-periodes">${periodesBtn}</div><div class="task-empty">Aucune vente sur ${B.label}.</div>`;
    return;
  }

  // ---------- 1) heures ----------
  const heuresB = Array.from({ length: 24 }, () => ({ n: 0, ca: 0 }));
  const heuresC = Array.from({ length: 24 }, () => 0);
  // ✅ journées saisies d'un coup (ex. le soir à la fermeture) : l'heure n'est pas la vraie heure de vente → ignorées ici
  const joursRafale = new Set();
  {
    const parJour = new Map();
    V.filter((x) => x.canal === "boutique").forEach((x) => { const k = toLocalDateStr(x.d); if (!parJour.has(k)) parJour.set(k, []); parJour.get(k).push(x.d.getTime()); });
    parJour.forEach((t, k) => {
      t.sort((a, b) => a - b);
      let max = 0;
      for (let i = 0, j = 0; i < t.length; i++) { while (t[i] - t[j] > 20 * 60000) j++; max = Math.max(max, i - j + 1); }
      if (max >= 4 && max >= t.length * 0.5) joursRafale.add(k);
    });
  }
  const nbJoursBoutique = new Set(V.filter((x) => x.canal === "boutique").map((x) => toLocalDateStr(x.d))).size;
  V.filter((x) => x.canal === "boutique" && !joursRafale.has(toLocalDateStr(x.d))).forEach((x) => { const h = x.d.getHours(); heuresB[h].n++; heuresB[h].ca += x.total; });
  D.cmdPeriode.forEach((x) => { heuresC[x.d.getHours()]++; });
  const hUtil = heuresB.map((h, i) => (h.n || heuresC[i] ? i : null)).filter((i) => i !== null);
  const hMin = Math.min(...hUtil, 9), hMax = Math.max(...hUtil, 21);
  const heuresIdx = []; for (let i = hMin; i <= hMax; i++) heuresIdx.push(i);
  const meilleureH = heuresIdx.slice().sort((a, b) => heuresB[b].ca - heuresB[a].ca)[0];
  const meilleureHC = heuresIdx.slice().sort((a, b) => heuresC[b] - heuresC[a])[0];
  const creneau = (h) => `${h}h–${h + 1}h`;
  // creux pendant les heures d'ouverture (heures avec au moins une vente dans la période)
  const ouvertes = heuresIdx.filter((h) => heuresB[h].n > 0);
  const creuse = ouvertes.slice().sort((a, b) => heuresB[a].ca - heuresB[b].ca)[0];

  // ---------- 2) jours de la semaine (moyenne par jour, pour être juste) ----------
  const jourIdx = (d) => (d.getDay() + 6) % 7;
  const nbOccur = Array(7).fill(0);
  { // nombre de lundis, mardis… dans la période (jusqu'à aujourd'hui)
    const debut = B.from === "0000-00-00" ? new Date(Math.min(...V.map((x) => x.d.getTime()))) : statsDateCmd(B.from);
    const fin = statsDateCmd(B.to);
    for (let d = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate()); d <= fin; d.setDate(d.getDate() + 1)) nbOccur[jourIdx(d)]++;
  }
  const jours = Array.from({ length: 7 }, () => ({ n: 0, ca: 0, nC: 0 }));
  V.forEach((x) => { const j = jours[jourIdx(x.d)]; j.n++; j.ca += x.total; });
  D.cmdPeriode.forEach((x) => { jours[jourIdx(x.d)].nC++; });
  const moyJour = jours.map((j, i) => (nbOccur[i] ? Math.round(j.ca / nbOccur[i]) : 0));
  const ordreJ = [0, 1, 2, 3, 4, 5, 6].filter((i) => nbOccur[i]).sort((a, b) => moyJour[b] - moyJour[a]);
  const joursOuverts = ordreJ.filter((i) => jours[i].n > 0);

  // ---------- 3) produits ----------
  const prod = new Map();
  V.forEach((x) => x.items.forEach((it) => {
    const k = proKey(it.name || "");
    if (!prod.has(k)) prod.set(k, { nom: it.name, qte: 0, ca: 0, boutique: 0, commande: 0 });
    const p = prod.get(k); const q = Number(it.qty) || 0;
    p.qte += q; p.ca += q * (Number(it.price) || 0); p[x.canal] += q;
  }));
  const P = [...prod.values()].filter((p) => p.qte > 0);
  const topQte = P.slice().sort((a, b) => b.qte - a.qte).slice(0, 15);
  const aCout = typeof getUnitCost === "function";
  const avecBenef = P.map((p) => { const c = aCout ? getUnitCost(p.nom) : null; return { ...p, benef: c === null ? null : p.ca - c * p.qte }; });
  const topBenef = avecBenef.filter((p) => p.benef !== null).sort((a, b) => b.benef - a.benef).slice(0, 8);
  const vendusCles = new Set(P.map((p) => proKey(p.nom)));
  const dormants = (products || []).filter((p) => !(typeof isServiceProduct === "function" && isServiceProduct(p)) && Number(p.stock) > 0 && !vendusCles.has(proKey(p.name)))
    .map((p) => ({ nom: p.name, stock: Number(p.stock), valeur: Number(p.stock) * ((aCout && getUnitCost(p.name)) || 0) }))
    .sort((a, b) => b.stock - a.stock);

  // ---------- 4) sources ----------
  const sources = statsGrouper(V, (x) => x.source).sort((a, b) => b.ca - a.ca);

  // ---------- 5) boutique vs commandes ----------
  const canal = (c) => { const L = V.filter((x) => x.canal === c); const ca = L.reduce((s, x) => s + x.total, 0); return { n: L.length, ca, pm: pm(ca, L.length) }; };
  const cB = canal("boutique"), cC = canal("commande");
  const prises = D.cmdPeriode.map((x) => x.c);
  const nbAnnul = prises.filter((c) => ["Annulée", "Retournée"].includes(c["Statut"])).length;
  const nbLivrees = prises.filter((c) => c["Statut"] === "Livrée").length;
  const nbEnCours = prises.length - nbAnnul - nbLivrees;
  const delais = prises.filter((c) => c["Statut"] === "Livrée" && c["Livrée le"]).map((c) => {
    const a = statsDateCmd(c["Créée le"]), b = statsDateCmd(c["Livrée le"]);
    return a && b ? (b - a) / 3600000 : null;
  }).filter((h) => h !== null && h >= 0);
  const delaiMoy = delais.length ? delais.reduce((s, h) => s + h, 0) / delais.length : null;
  const delaiTxt = delaiMoy === null ? "—" : delaiMoy < 24 ? `${Math.round(delaiMoy)} h` : `${(delaiMoy / 24).toFixed(1)} jours`;
  // par semaine (lundi)
  const lundi = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - jourIdx(x)); return toLocalDateStr(x); };
  const semaines = new Map();
  V.forEach((x) => { const k = lundi(x.d); if (!semaines.has(k)) semaines.set(k, { boutique: 0, commande: 0 }); semaines.get(k)[x.canal] += x.total; });
  const semK = [...semaines.keys()].sort().slice(-16);

  // ---------- 6) paiements ----------
  const paiements = statsGrouper(V, (x) => (typeof formatPaymentMethod === "function" ? formatPaymentMethod(x.paiement) : x.paiement)).sort((a, b) => b.ca - a.ca);

  // ---------- 7) clients ----------
  const parClient = new Map();
  V.filter((x) => x.client).forEach((x) => { parClient.set(x.client, (parClient.get(x.client) || 0) + 1); });
  const nbClients = parClient.size;
  const fideles = [...parClient.values()].filter((n) => n >= 2).length;
  const sansClient = V.filter((x) => !x.client).length;

  // ---------- 💡 À retenir ----------
  const conseils = [];
  if (heuresB[meilleureH]?.ca && nbJoursBoutique - joursRafale.size >= 3) conseils.push(`⏰ En boutique, le meilleur créneau est <strong>${creneau(meilleureH)}</strong> (${fmt(heuresB[meilleureH].ca)} F, ${heuresB[meilleureH].n} ventes) : tout le monde en poste, rayon rempli, pas de pause à ce moment-là.`);
  if (heuresC[meilleureHC]) conseils.push(`📲 Les commandes arrivent surtout vers <strong>${creneau(meilleureHC)}</strong> : c'est le moment de répondre vite sur WhatsApp et de publier.`);
  if (nbJoursBoutique - joursRafale.size >= 3 && creuse !== undefined && creuse !== meilleureH && heuresB[creuse].n) conseils.push(`😴 Créneau le plus calme : <strong>${creneau(creuse)}</strong> (${fmt(heuresB[creuse].ca)} F). Idéal pour le rangement, les photos, ou une petite promo « happy hour » pour l'animer.`);
  if (joursOuverts.length >= 2) {
    const fort = joursOuverts[0], faible = joursOuverts[joursOuverts.length - 1];
    conseils.push(`📅 Meilleur jour : <strong>${STATS_JOURS[fort]}</strong> (${fmt(moyJour[fort])} F en moyenne). Jour le plus faible : <strong>${STATS_JOURS[faible]}</strong> (${fmt(moyJour[faible])} F) : bon jour pour un live, une promo ou une relance clients.`);
  }
  if (topQte[0]) conseils.push(`🏆 Produit n°1 : <strong>${proEscape(topQte[0].nom)}</strong> (${topQte[0].qte} vendus). Ne jamais être en rupture dessus.`);
  if (topBenef[0] && topBenef[0].nom !== topQte[0]?.nom) conseils.push(`💰 Celui qui rapporte le plus : <strong>${proEscape(topBenef[0].nom)}</strong> (${fmt(Math.round(topBenef[0].benef))} F de bénéfice). À mettre en avant.`);
  const srcCmd = sources.filter((s) => !/^Boutique|^Vente en gros/.test(s.cle));
  if (srcCmd[0]) conseils.push(`📣 Meilleure source de commandes : <strong>${proEscape(srcCmd[0].cle)}</strong> (${fmt(srcCmd[0].ca)} F).${srcCmd.length > 1 ? ` Ensuite : ${srcCmd.slice(1, 3).map((s) => proEscape(s.cle) + " " + fmt(s.ca) + " F").join(", ")}.` : ""}`);
  if (cC.n && cB.n) conseils.push(`🛵 Panier moyen : commandes <strong>${fmt(cC.pm)} F</strong> contre boutique <strong>${fmt(cB.pm)} F</strong>.${cC.pm < cB.pm * 0.95 ? " Les commandes rapportent moins par client : propose un 2e produit ou un minimum pour la livraison gratuite." : cC.pm > cB.pm * 1.05 ? " Les commandes rapportent plus par client : continue à pousser la livraison." : " C'est à peu près pareil."}`);
  if (prises.length >= 5 && pct(nbAnnul, prises.length) >= 10) conseils.push(`⚠️ <strong>${pct(nbAnnul, prises.length)} %</strong> des commandes sont annulées ou retournées : confirmer par appel avant d'envoyer le livreur.`);
  if (dormants.length) conseils.push(`📦 <strong>${dormants.length} produit(s) en stock ne se sont pas vendus</strong> sur ${B.label} (ex. ${dormants.slice(0, 3).map((d) => proEscape(d.nom)).join(", ")}) : à mettre en vitrine, en live ou en lot.`);
  if (V.length >= 10 && pct(sansClient, V.length) >= 50) conseils.push(`👤 ${pct(sansClient, V.length)} % des ventes n'ont pas de client enregistré : demande le numéro pour pouvoir relancer et fidéliser.`);

  const carte = (l, v, s = "") => `<div class="card"><div class="label">${l}</div><div class="value">${v}</div>${s ? `<div class="sub">${s}</div>` : ""}</div>`;
  const barre = (v, max, coul = "#ec4899") => `<div style="background:#f3f4f6;border-radius:6px;height:8px;min-width:60px;"><div style="width:${max ? Math.round((v / max) * 100) : 0}%;height:100%;border-radius:6px;background:${coul};"></div></div>`;
  const maxSrc = Math.max(...sources.map((s) => s.ca), 1);
  const maxPrd = Math.max(...topQte.map((p) => p.qte), 1);

  box.innerHTML = `
    <div class="stats-periodes">${periodesBtn}
      <span class="help-text" style="margin-left:6px;">Période : ${B.label}</span></div>

    <div class="dashboard-summary">
      ${carte("💵 Chiffre d'affaires", fmt(caTot) + " F", `${V.length} ventes`)}
      ${carte("🧺 Panier moyen", fmt(pm(caTot, V.length)) + " F")}
      ${carte("🏪 Boutique", fmt(cB.ca) + " F", `${pct(cB.ca, caTot)} % • ${cB.n} ventes`)}
      ${carte("🛵 Commandes livrées", fmt(cC.ca) + " F", `${pct(cC.ca, caTot)} % • ${cC.n} commandes`)}
    </div>
    ${D.rembourse ? `<p class="help-text">Remboursements sur la période : ${fmt(D.rembourse)} F (${D.nbRemb}), non comptés ci-dessous.</p>` : ""}

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">💡 À retenir</h3>
      ${conseils.length ? `<ul style="margin:0;padding-left:18px;line-height:1.6;">${conseils.map((c) => `<li>${c}</li>`).join("")}</ul>` : `<div class="help-text">Pas encore assez de ventes.</div>`}
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">⏰ Les heures qui vendent</h3>
      <div style="height:260px;"><canvas id="stats-heures"></canvas></div>
      <p class="help-text">Barres : argent encaissé en boutique par heure. Ligne : commandes reçues (heure où la commande a été prise, pas l'heure de livraison).</p>
      ${joursRafale.size ? `<p class="help-text">⚠️ ${joursRafale.size} journée(s) sur ${nbJoursBoutique} ignorée(s) pour les heures : leurs ventes ont été saisies d'un coup (en fin de journée), on ne connaît pas leur vraie heure. Pour des heures justes, enregistre chaque vente au moment où elle a lieu.</p>` : ""}
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">📅 Les jours qui vendent</h3>
      <div style="height:240px;"><canvas id="stats-jours"></canvas></div>
      <div class="table-wrapper"><table><thead><tr><th>Jour</th><th>Moyenne par jour</th><th>Ventes</th><th>Commandes prises</th></tr></thead><tbody>
        ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<tr><td data-label="Jour">${STATS_JOURS[i]}${i === ordreJ[0] && jours[i].n ? " 🏆" : ""}</td><td data-label="Moyenne"><strong>${fmt(moyJour[i])} F</strong></td><td data-label="Ventes">${jours[i].n}</td><td data-label="Commandes">${jours[i].nC}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="help-text">« Moyenne par jour » = argent encaissé ce jour-là ÷ nombre de ${"lundis, mardis…"} dans la période : on compare des choses comparables.</p>
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">🏆 Produits les plus vendus</h3>
      <div class="table-wrapper"><table><thead><tr><th>#</th><th>Produit</th><th>Vendus</th><th></th><th>Boutique / Commandes</th><th>CA</th></tr></thead><tbody>
        ${topQte.map((p, i) => `<tr><td>${i + 1}</td><td data-label="Produit">${proEscape(p.nom)}</td><td data-label="Vendus"><strong>${p.qte}</strong></td><td>${barre(p.qte, maxPrd)}</td><td data-label="Boutique / Commandes">${p.boutique} / ${p.commande}</td><td data-label="CA">${fmt(p.ca)} F</td></tr>`).join("")}
      </tbody></table></div>
      ${topBenef.length ? `<h4 style="margin:12px 0 4px;">💰 Ceux qui rapportent le plus (bénéfice)</h4>
        <div class="table-wrapper"><table><tbody>${topBenef.map((p) => `<tr><td>${proEscape(p.nom)}</td><td>${p.qte} vendus</td><td><strong class="${p.benef >= 0 ? "text-pos" : "text-neg"}">${fmt(Math.round(p.benef))} F</strong></td></tr>`).join("")}</tbody></table></div>
        <p class="help-text">Bénéfice au prix catalogue, avant remises, pour les produits dont le coût de revient est renseigné sur cet appareil.</p>` : ""}
      ${dormants.length ? `<h4 style="margin:12px 0 4px;">😴 En stock mais pas vendus sur la période (${dormants.length})</h4>
        <div class="help-text" style="line-height:1.7;">${dormants.slice(0, 30).map((d) => `${proEscape(d.nom)} <small>(${d.stock})</small>`).join(" • ")}${dormants.length > 30 ? " • …" : ""}</div>` : ""}
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">📣 Sources de vente</h3>
      <div class="table-wrapper"><table><thead><tr><th>Source</th><th>CA</th><th></th><th>Part</th><th>Ventes</th><th>Panier moyen</th></tr></thead><tbody>
        ${sources.map((s, i) => `<tr><td data-label="Source">${proEscape(s.cle)}</td><td data-label="CA"><strong>${fmt(s.ca)} F</strong></td><td>${barre(s.ca, maxSrc, STATS_COULEURS[i % STATS_COULEURS.length])}</td><td data-label="Part">${pct(s.ca, caTot)} %</td><td data-label="Ventes">${s.n}</td><td data-label="Panier moyen">${fmt(pm(s.ca, s.n))} F</td></tr>`).join("")}
      </tbody></table></div>
      <p class="help-text">Commandes : source choisie dans Livraisons (comptées quand elles sont livrées). Boutique : ventes en caisse (« client du live » = case 🎥 cochée).</p>
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">🏪 Boutique ou 🛵 commandes ?</h3>
      <div class="table-wrapper"><table><thead><tr><th></th><th>🏪 Boutique</th><th>🛵 Commandes</th></tr></thead><tbody>
        <tr><td>Argent encaissé</td><td><strong>${fmt(cB.ca)} F</strong> (${pct(cB.ca, caTot)} %)</td><td><strong>${fmt(cC.ca)} F</strong> (${pct(cC.ca, caTot)} %)</td></tr>
        <tr><td>Nombre de ventes</td><td>${cB.n}</td><td>${cC.n} livrées</td></tr>
        <tr><td>Panier moyen</td><td>${fmt(cB.pm)} F</td><td>${fmt(cC.pm)} F</td></tr>
      </tbody></table></div>
      <div style="height:240px;margin-top:8px;"><canvas id="stats-semaines"></canvas></div>
      <h4 style="margin:12px 0 4px;">Commandes prises sur la période : ${prises.length}</h4>
      <div class="dashboard-summary">
        ${carte("✅ Livrées", nbLivrees, `${pct(nbLivrees, prises.length)} %`)}
        ${carte("⏳ En cours", nbEnCours, `${pct(nbEnCours, prises.length)} %`)}
        ${carte("❌ Annulées / retournées", nbAnnul, `${pct(nbAnnul, prises.length)} %`)}
        ${carte("⏱️ Délai moyen", delaiTxt, "de la commande à la livraison")}
      </div>
    </div>

    <div class="payment-section" style="margin-top:12px;">
      <h3 style="margin-top:0;">💳 Paiements et 👤 clients</h3>
      <div class="table-wrapper"><table><tbody>
        ${paiements.map((p) => `<tr><td>${proEscape(p.cle)}</td><td><strong>${fmt(p.ca)} F</strong></td><td>${pct(p.ca, caTot)} %</td><td>${p.n} ventes</td></tr>`).join("")}
      </tbody></table></div>
      <div class="dashboard-summary" style="margin-top:8px;">
        ${carte("Clients différents", nbClients, "ventes avec un client enregistré")}
        ${carte("Clients revenus", fideles, nbClients ? `${pct(fideles, nbClients)} % ont acheté 2 fois ou plus` : "")}
        ${carte("Ventes sans client", sansClient, `${pct(sansClient, V.length)} % des ventes`)}
      </div>
      ${D.reglementsCredit ? `<p class="help-text">Règlements de crédits reçus : ${fmt(D.reglementsCredit)} F (pas comptés comme ventes ici).</p>` : ""}
    </div>
    <p class="help-text">Ventes B2B (gros, dépôt-vente) : voir l'onglet B2B. Ventes à crédit non comptées tant qu'elles ne sont pas payées.</p>`;

  // ---------- graphiques ----------
  const opts = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: true } } };
  statsChart("stats-heures", {
    data: {
      labels: heuresIdx.map((h) => h + "h"),
      datasets: [
        { type: "bar", label: "Boutique (F)", data: heuresIdx.map((h) => heuresB[h].ca), backgroundColor: heuresIdx.map((h) => (h === meilleureH ? "#ec4899" : "#f9a8d4")), yAxisID: "y" },
        { type: "line", label: "Commandes reçues", data: heuresIdx.map((h) => heuresC[h]), borderColor: "#f97316", backgroundColor: "#f97316", tension: 0.3, yAxisID: "y1" }
      ]
    },
    options: { ...opts, scales: { y: { beginAtZero: true, position: "left" }, y1: { beginAtZero: true, position: "right", grid: { drawOnChartArea: false }, ticks: { precision: 0 } } } }
  });
  statsChart("stats-jours", {
    type: "bar",
    data: { labels: STATS_JOURS.map((j) => j.slice(0, 3)), datasets: [{ label: "Moyenne par jour (F)", data: moyJour, backgroundColor: moyJour.map((v, i) => (i === ordreJ[0] ? "#ec4899" : "#fdba74")) }] },
    options: { ...opts, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
  });
  statsChart("stats-semaines", {
    type: "bar",
    data: {
      labels: semK.map((k) => "sem. " + fmtDateFr(k).slice(0, 5)),
      datasets: [
        { label: "🏪 Boutique", data: semK.map((k) => semaines.get(k).boutique), backgroundColor: "#ec4899" },
        { label: "🛵 Commandes", data: semK.map((k) => semaines.get(k).commande), backgroundColor: "#f97316" }
      ]
    },
    options: { ...opts, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }
  });
}
let statsRenderStatsLivChargé = false;
