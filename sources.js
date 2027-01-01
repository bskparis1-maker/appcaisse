// =====================================================================
// ================== 🧭 SOURCES DES VENTES (Pro, 01/01/2027) ==================
// =====================================================================
// • Nouvelle source « 🌐 Site web » dans les commandes (Livraisons) et dans la caisse.
// • Caisse : choix de la source de chaque vente (🏪 Boutique par défaut). Cochée « Vente du live » → 🎥 Live.
// • Pro → 🧭 Sources : combien chaque source a rapporté (ventes, CA, part, panier moyen, bénéfice estimé) sur une période,
//   et l'évolution sur 6 mois.
// Source d'une vente : champ « source » (nouvelles ventes) ; pour les anciennes : live → Live, livraison → source de
// la commande, remboursement → source de la vente remboursée, sinon Boutique.
// Fichier chargé après livraisons.js (à la fin de index.html).

const SRC_LISTE = ["Boutique", "Stand", "Site web", "Live", "Instagram", "WhatsApp", "Appel", "Autre"];
const SRC_ICO = { Boutique: "🏪", Stand: "⛺", "Site web": "🌐", Live: "🎥", Instagram: "📸", WhatsApp: "💬", Appel: "📞", Autre: "✳️", "Non renseignée": "❔" };
const SRC_COULEUR = { Boutique: "#ec4899", Stand: "#ca8a04", "Site web": "#2563eb", Live: "#7c3aed", Instagram: "#f97316", WhatsApp: "#16a34a", Appel: "#0891b2", Autre: "#6b7280", "Non renseignée": "#9ca3af" };
const SRC_CAISSE = SRC_LISTE.filter((s) => s !== "Live" && s !== "Stand"); // live et stand : avec leur case à cocher
const src = { periode: "mois", du: "", au: "", choixCaisse: "Boutique" };

// ---------- 🌐 Site web dans les commandes ----------
if (typeof LIV_SOURCES !== "undefined" && !LIV_SOURCES.includes("Site web")) {
  LIV_SOURCES.splice(Math.max(0, LIV_SOURCES.indexOf("Autre")), 0, "Site web");
  if (typeof LIV_SOURCE_ICONS !== "undefined") LIV_SOURCE_ICONS["Site web"] = "🌐";
}

// ---------- source d'une vente ----------
function srcNormaliser(s) {
  const t = String(s || "").trim();
  if (!t) return "";
  const k = SRC_LISTE.find((x) => x.toLowerCase() === t.toLowerCase());
  return k || t;
}
function sourceDeVente(s, _profondeur) {
  if (!s) return "Boutique";
  // ✅ vente cochée « Vente du stand » = ⛺ Stand (aussi les anciennes ventes et leurs remboursements)
  if (s.stand && (!s.source || srcNormaliser(s.source) === "Boutique")) return "Stand";
  if (s.source) return srcNormaliser(s.source);
  if (s.liveId) return "Live";
  const motif = String(s.discountReason || "");
  const mCmd = motif.match(/^Livraison\s+(\S+)/);
  if (mCmd) {
    const c = (typeof liv !== "undefined" && liv.commandes || []).find((x) => String(x["ID"]) === mCmd[1]);
    return c && c["Source"] ? srcNormaliser(c["Source"]) : "Non renseignée";
  }
  // remboursement : même source que la vente remboursée
  const mRef = motif.match(/\[ref:([^\]]+)\]/);
  if (mRef && !_profondeur) {
    const o = (sales || []).find((x) => String(x.date) === mRef[1] && !String(x.discountReason || "").includes("[ref:"));
    if (o) return sourceDeVente(o, 1);
  }
  return "Boutique";
}

// ---------- caisse : choix de la source ----------
function sourceVenteCaisse() {
  if (typeof liveIdVenteCaisse === "function" && liveIdVenteCaisse()) return "Live";
  if (document.getElementById("stand-caisse")?.checked && (src.choixCaisse || "Boutique") === "Boutique") return "Stand";
  return src.choixCaisse || "Boutique";
}
function sourceVenteReset() { src.choixCaisse = "Boutique"; srcRendreCaisse(); }
function srcChoisirCaisse(s) { src.choixCaisse = s; srcRendreCaisse(); }
function srcRendreCaisse() {
  let box = document.getElementById("src-caisse");
  if (!box) {
    const ancre = document.querySelector(".stand-caisse") || document.getElementById("confirm-sale-btn");
    if (!ancre) return;
    box = document.createElement("div");
    box.id = "src-caisse";
    box.className = "checkout-block src-caisse";
    ancre.insertAdjacentElement(ancre.classList.contains("stand-caisse") ? "afterend" : "beforebegin", box);
  }
  box.innerHTML = `<div class="src-titre">🧭 Source de la vente</div>
    <div class="src-chips">${SRC_CAISSE.map((s) => `<button type="button" class="src-chip ${s === src.choixCaisse ? "active" : ""}" onclick="srcChoisirCaisse('${s}')">${SRC_ICO[s]} ${s}</button>`).join("")}</div>
    <small class="help-text">« Vente du live » cochée = 🎥 Live • « Vente du stand » cochée = ⛺ Stand, automatiquement.</small>`;
}

// =====================================================================
// Pro → 🧭 Sources
// =====================================================================
function srcBornes() {
  const auj = todayLocalStr();
  const d = new Date(auj + "T12:00:00");
  const ymd = (x) => toLocalDateStr(x);
  if (src.periode === "jour") return [auj, auj, "Aujourd'hui"];
  if (src.periode === "7j") { const a = new Date(d); a.setDate(a.getDate() - 6); return [ymd(a), auj, "7 derniers jours"]; }
  if (src.periode === "mois") return [auj.slice(0, 8) + "01", auj, "Ce mois-ci"];
  if (src.periode === "moisDernier") { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12), b = new Date(d.getFullYear(), d.getMonth(), 0, 12); return [ymd(a), ymd(b), "Mois dernier"]; }
  if (src.periode === "annee") return [auj.slice(0, 4) + "-01-01", auj, "Cette année"];
  return [src.du || auj, src.au || auj, "Période choisie"];
}
function srcCoutVente(s) {
  let cout = 0, manque = false;
  (s.items || []).forEach((it) => {
    const nom = it.name || "";
    if (typeof PRO_NON_PRODUCT_ITEMS !== "undefined" && PRO_NON_PRODUCT_ITEMS.includes(proKey(nom))) return;
    const u = typeof getUnitCost === "function" ? getUnitCost(nom) : null;
    if (u === null || u === undefined) { if (Number(it.qty)) manque = true; return; }
    cout += u * (Number(it.qty) || 0);
  });
  return { cout, manque };
}
function srcCalcul(du, au) {
  const par = {};
  let total = 0, nb = 0, manque = false;
  (sales || []).forEach((s) => {
    const k = String(dateKeyOf(s.date));
    if (!k || k < du || k > au) return;
    const so = sourceDeVente(s);
    const rem = typeof isRefundSale === "function" && isRefundSale(s);
    const t = Number(s.total) || 0;
    const c = srcCoutVente(s);
    par[so] = par[so] || { ca: 0, ventes: 0, remb: 0, cout: 0, manque: false };
    par[so].ca += t;
    par[so].cout += c.cout;
    if (c.manque) { par[so].manque = true; manque = true; }
    if (rem) par[so].remb++; else par[so].ventes++;
    total += t;
    if (!rem) nb++;
  });
  return { par, total, nb, manque };
}

function renderSourcesView() {
  const box = document.getElementById("sources-content");
  if (!box || box.classList.contains("hidden")) return;
  const [du, au, lib] = srcBornes();
  const R = srcCalcul(du, au);
  // ✅ toutes les sources affichées, même sans vente sur la période (0 F)
  SRC_LISTE.forEach((k) => { if (!R.par[k]) R.par[k] = { ca: 0, ventes: 0, remb: 0, cout: 0, manque: false }; });
  const lignes = Object.entries(R.par).sort((a, b) => b[1].ca - a[1].ca || SRC_LISTE.indexOf(a[0]) - SRC_LISTE.indexOf(b[0]));
  const maxCa = Math.max(1, ...lignes.map(([, v]) => v.ca));
  const P = [["jour", "Aujourd'hui"], ["7j", "7 jours"], ["mois", "Ce mois"], ["moisDernier", "Mois dernier"], ["annee", "Cette année"], ["perso", "Du… au…"]];
  // 6 derniers mois
  const auj = todayLocalStr();
  const mois = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(Number(auj.slice(0, 4)), Number(auj.slice(5, 7)) - 1 - i, 1, 12); mois.push(toLocalDateStr(d).slice(0, 7)); }
  const parMois = mois.map((m) => srcCalcul(m + "-01", m + "-31"));
  const toutes = [...new Set(SRC_LISTE.concat(parMois.flatMap((x) => Object.keys(x.par))))].sort((a, b) => SRC_LISTE.indexOf(a) - SRC_LISTE.indexOf(b));
  const nomMois = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("fr-FR", { month: "short", year: "2-digit" });
  const pct = (x) => (R.total > 0 ? Math.round((x * 1000) / R.total) / 10 : 0).toString().replace(".", ",");

  box.innerHTML = `
    <div class="src-periodes">${P.map(([k, l]) => `<button type="button" class="${src.periode === k ? "primary-btn" : "secondary-btn"} small-btn" onclick="src.periode='${k}';renderSourcesView()">${l}</button>`).join("")}</div>
    ${src.periode === "perso" ? `<div class="src-perso"><label>Du <input type="date" value="${du}" onchange="src.du=this.value;renderSourcesView()"></label>
      <label>Au <input type="date" value="${au}" onchange="src.au=this.value;renderSourcesView()"></label></div>` : ""}
    <div class="dashboard-summary" style="margin:10px 0;">
      <div class="card"><div class="label">${proEscape(lib)}</div><div class="value">${fmt(R.total)} FCFA</div><div class="sub">${R.nb} vente(s) • du ${fmtDateFr(du)} au ${fmtDateFr(au)}</div></div>
      <div class="card"><div class="label">Meilleure source</div><div class="value">${R.total > 0 ? `${SRC_ICO[lignes[0][0]] || "✳️"} ${proEscape(lignes[0][0])}` : "—"}</div><div class="sub">${R.total > 0 ? pct(lignes[0][1].ca) + " % du CA" : ""}</div></div>
    </div>
    ${R.nb || R.total ? `
    <div class="src-barres">${lignes.map(([k, v]) => `<div class="src-barre">
        <div class="src-barre-nom">${SRC_ICO[k] || "✳️"} ${proEscape(k)}</div>
        <div class="src-barre-fond"><div style="width:${Math.max(0, (v.ca / maxCa) * 100)}%;background:${SRC_COULEUR[k] || "#6b7280"};"></div></div>
        <div class="src-barre-val">${fmt(v.ca)} F <small>${pct(v.ca)} %</small></div></div>`).join("")}</div>
    <div class="table-wrapper"><table>
      <thead><tr><th>Source</th><th>Ventes</th><th>CA</th><th>Part</th><th>Panier moyen</th><th>Bénéfice estimé*</th></tr></thead>
      <tbody>${lignes.map(([k, v]) => `<tr>
        <td data-label="Source"><strong>${SRC_ICO[k] || "✳️"} ${proEscape(k)}</strong></td>
        <td data-label="Ventes">${v.ventes || "—"}${v.remb ? ` <small>(${v.remb} remb.)</small>` : ""}</td>
        <td data-label="CA">${fmt(v.ca)} FCFA</td>
        <td data-label="Part">${pct(v.ca)} %</td>
        <td data-label="Panier moyen">${v.ventes ? fmt(Math.round(v.ca / v.ventes)) + " FCFA" : "—"}</td>
        <td data-label="Bénéfice estimé">${fmt(Math.round(v.ca - v.cout))} FCFA${v.manque ? " ⚠️" : ""}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="help-text">* CA moins le coût d'achat des produits (coûts de revient de Pro → Résultat, gardés sur cet appareil). ${R.manque ? "⚠️ = des produits vendus n'ont pas de coût de revient (comptés 0) : le bénéfice est surestimé." : ""}
      Les remboursements sont retirés de la source de la vente remboursée. Les ventes d'avant le 01/01/2027 n'avaient pas de source : elles sont comptées 🏪 Boutique (sauf live, stand et livraisons).</p>`
    : `<div class="task-empty">Aucune vente sur cette période.</div>`}

    <h3 style="margin:16px 0 6px;">📅 Évolution sur 6 mois</h3>
    <div class="table-wrapper"><table>
      <thead><tr><th>Source</th>${mois.map((m) => `<th>${nomMois(m)}</th>`).join("")}</tr></thead>
      <tbody>${toutes.map((k) => `<tr><td data-label="Source">${SRC_ICO[k] || "✳️"} ${proEscape(k)}</td>${parMois.map((x, i) => `<td data-label="${nomMois(mois[i])}">${x.par[k] ? fmt(x.par[k].ca) : "—"}</td>`).join("")}</tr>`).join("")}
        <tr><td><strong>Total</strong></td>${parMois.map((x) => `<td><strong>${fmt(x.total)}</strong></td>`).join("")}</tr></tbody>
    </table></div>`;
}

// ---------- branchements ----------
(function srcBrancher() {
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "sources")) {
    const i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "stats");
    PRO_SOUS_ONGLETS.splice(i >= 0 ? i + 1 : 2, 0, { view: "sources", label: "🧭 Sources" });
  }
  if (!document.getElementById("view-sources")) {
    const s = document.createElement("section");
    s.id = "view-sources";
    s.className = "view hidden";
    s.innerHTML = `<h2>Sources des ventes 🧭</h2>
      <div id="lock-sources" class="pro-lock hidden"><div style="font-size:34px;">🔒</div>
        <p class="help-text">Entre le code pour voir d'où viennent les ventes.</p>
        <form onsubmit="unlockView(event, 'sources')"><input type="password" id="lock-sources-input" inputmode="numeric" maxlength="10" placeholder="Code" autocomplete="off" />
        <button type="submit" class="primary-btn">Déverrouiller</button></form>
        <p id="lock-sources-error" class="pro-error hidden">Code incorrect.</p></div>
      <div id="sources-content" class="hidden"></div>`;
    const apres = document.getElementById("view-stats") || document.querySelector("section.view:last-of-type");
    if (apres) apres.insertAdjacentElement("afterend", s); else (document.querySelector("main") || document.body).appendChild(s);
  }
  if (typeof showView === "function") {
    const avant = showView;
    window.showView = function (viewName) {
      avant.apply(this, arguments);
      if (viewName === "sources" && typeof applyViewLock === "function" && applyViewLock("sources")) {
        renderSourcesView();
        // commandes à jour (source des livraisons)
        if (typeof liv !== "undefined" && typeof livCharger === "function") {
          if (!(liv.commandes || []).length && typeof livLireCache === "function") { livLireCache(); renderSourcesView(); }
          livCharger(true).then(renderSourcesView).catch(() => {});
        }
      }
      if (viewName === "caisse" || viewName === "sale") srcRendreCaisse();
    };
  }
  if (typeof lockPro === "function") {
    const avantLock = lockPro;
    window.lockPro = function () { avantLock.apply(this, arguments); if (typeof applyViewLock === "function") applyViewLock("sources"); };
  }
  if (typeof refreshProIfVisible === "function") {
    const avantR = refreshProIfVisible;
    window.refreshProIfVisible = function () { const r = avantR.apply(this, arguments); try { renderSourcesView(); } catch (e) {} return r; };
  }
  srcRendreCaisse();
  const st = document.createElement("style");
  st.textContent = `
    .src-caisse .src-titre { font-weight: 700; margin-bottom: 6px; }
    .src-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .src-chip { border: 1px solid #e5e7eb; background: #fff; border-radius: 999px; padding: 6px 12px; font-size: 14px; cursor: pointer; }
    .src-chip.active { background: #ec4899; border-color: #ec4899; color: #fff; font-weight: 700; }
    .src-periodes { display: flex; flex-wrap: wrap; gap: 6px; }
    .src-perso { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
    .src-barres { display: grid; gap: 8px; margin: 10px 0 14px; }
    .src-barre { display: grid; grid-template-columns: 130px 1fr 150px; gap: 8px; align-items: center; font-size: 14px; }
    .src-barre-fond { background: #f3f4f6; border-radius: 999px; height: 16px; overflow: hidden; }
    .src-barre-fond div { height: 100%; border-radius: 999px; }
    .src-barre-val { text-align: right; font-weight: 700; } .src-barre-val small { color: #6b7280; font-weight: 400; }
    @media (max-width: 600px) { .src-barre { grid-template-columns: 95px 1fr 105px; font-size: 13px; } }
  `;
  document.head.appendChild(st);
})();
