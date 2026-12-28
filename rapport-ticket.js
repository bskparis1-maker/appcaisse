// =====================================================================
// ================== 🧾 RAPPORT DU JOUR EN VERSION TICKET (28/12) ==================
// =====================================================================
// Onglet Ventes : bouton « 🧾 Rapport du jour (ticket) » à côté de « Rapport du jour (PDF) ».
// Mêmes chiffres que le rapport A4 (ventes, remises, produits, frais, résultat), en plus court,
// avec le détail Espèces / Wave / Orange Money.
// • POS-80 connectée → impression directe sur l'imprimante de tickets.
// • Sinon → fenêtre au format ticket 80 mm (bouton Imprimer / POS-80).
// Fichier indépendant : rien n'est changé dans app.js (il utilise ses fonctions).

function rtDonnees(dateStr) {
  const ventes = getSalesForDate(dateStr);
  const frais = getExpensesForDate(dateStr);
  const nbClients = typeof getUniqueClientsCountForDate === "function" ? getUniqueClientsCountForDate(dateStr) : 0;
  let ca = 0, remises = 0, nbRemb = 0, montantRemb = 0;
  const paie = { cash: 0, wave: 0, orange: 0, autre: 0 };
  const produits = {};
  const prixDe = (item) => {
    let u = Number(item.price) || 0;
    if (!u && item.name) {
      const p = (products || []).find((pp) => String(pp.name).toLowerCase() === String(item.name).toLowerCase());
      if (p) u = Number(p.price) || 0;
    }
    return u;
  };
  ventes.forEach((s) => {
    const total = Number(s.total) || 0;
    ca += total;
    if (total < 0) { nbRemb++; montantRemb += total; }
    const m = String(s.paymentMethod || "cash").toLowerCase();
    if (m === "wave") paie.wave += total;
    else if (m === "orange") paie.orange += total;
    else if (typeof isCashPayment !== "function" || isCashPayment(m)) paie.cash += total;
    else paie.autre += total;
    const remise = ((Number(s.promoDiscount) || 0) + (Number(s.manualDiscount) || 0) + (Number(s.loyaltyDiscount) || 0) + (Number(s.birthdayDiscount) || 0)) || (Number(s.discountAmount) || 0);
    remises += remise;
    // montant de chaque produit après remise (remise répartie au prorata, comme le rapport A4)
    const base = (s.items || []).reduce((t, it) => t + prixDe(it) * (Number(it.qty) || 0), 0);
    (s.items || []).forEach((it) => {
      const q = Number(it.qty) || 0;
      if (!q) return;
      const ligne = prixDe(it) * q;
      const fin = base > 0 && remise > 0 ? Math.max(0, ligne - Math.round(remise * ligne / base)) : ligne;
      const nom = it.name || "Produit";
      if (!produits[nom]) produits[nom] = { qte: 0, montant: 0 };
      produits[nom].qte += total < 0 ? -Math.abs(q) : q; // remboursement : article rendu
      produits[nom].montant += fin;
    });
  });
  const listeFrais = frais.map((e) => {
    const d = new Date(e.date);
    const i = typeof parseExpense === "function" ? parseExpense(e) : { category: "", motif: e.label || "" };
    return { heure: isNaN(d.getTime()) ? "" : d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }), motif: [i.category, i.motif].filter(Boolean).join(" : "), montant: Number(e.amount) || 0 };
  });
  const totalFrais = listeFrais.reduce((t, f) => t + f.montant, 0);
  const lignesProduits = Object.entries(produits).map(([nom, v]) => ({ nom, ...v })).sort((a, b) => b.montant - a.montant);
  return {
    dateStr, nbVentes: ventes.length, nbClients, ca, remises, panier: ventes.length ? Math.round(ca / ventes.length) : 0,
    paie, nbRemb, montantRemb, produits: lignesProduits, nbArticles: lignesProduits.reduce((t, p) => t + p.qte, 0),
    frais: listeFrais, totalFrais, net: ca - totalFrais
  };
}

const rtDateFr = (dateStr) => new Date(dateStr + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

// ---------- POS-80 (impression directe) ----------
function rtTicketPos(D) {
  const t = new PosTicket(posReglages());
  const maintenant = new Date().toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  t.align("center").gras(true).taille(2, 2).ligne(BOUTIQUE.nom).taille(1, 1);
  t.ligne("RAPPORT DU JOUR").gras(false);
  t.centre(rtDateFr(D.dateStr));
  t.centre("Imprime le " + maintenant);
  t.sep();
  t.gras(true).ligne("VENTES").gras(false);
  t.lr("Nombre de ventes", String(D.nbVentes));
  t.lr("Clients", String(D.nbClients));
  t.lr("Articles vendus", String(D.nbArticles));
  t.lr("Remises", fmt(D.remises) + " F");
  if (D.nbRemb) t.lr(`Remboursements (${D.nbRemb})`, fmt(D.montantRemb) + " F");
  t.lr("Panier moyen", fmt(D.panier) + " F");
  t.gras(true).taille(1, 2).lr("CHIFFRE D'AFFAIRES", fmt(D.ca) + " F").taille(1, 1).gras(false);
  t.sep();
  t.gras(true).ligne("PAIEMENTS").gras(false);
  t.lr("Especes", fmt(D.paie.cash) + " F");
  t.lr("Wave", fmt(D.paie.wave) + " F");
  t.lr("Orange Money", fmt(D.paie.orange) + " F");
  if (D.paie.autre) t.lr("Autre", fmt(D.paie.autre) + " F");
  t.sep();
  t.gras(true).ligne("PRODUITS VENDUS").gras(false);
  if (!D.produits.length) t.ligne("Aucun detail produit.");
  D.produits.forEach((p) => {
    t.couper(posNettoyer(p.nom)).forEach((x) => t.ligne(x));
    t.lr("  x " + p.qte, fmt(p.montant) + " F");
  });
  t.sep();
  t.gras(true).ligne("FRAIS DU JOUR").gras(false);
  if (!D.frais.length) t.ligne("Aucun frais.");
  D.frais.forEach((f) => {
    const g = (f.heure ? f.heure + " " : "") + posNettoyer(f.motif || "Frais");
    const dv = fmt(f.montant) + " F";
    if (g.length + dv.length + 2 <= t.W) t.lr(g, dv);
    else { t.couper(g, t.W).forEach((x) => t.ligne(x)); t.lr("", dv); }
  });
  t.lr("Total des frais", fmt(D.totalFrais) + " F");
  t.sep();
  t.lr("Ventes", fmt(D.ca) + " F");
  t.lr("- Frais", fmt(D.totalFrais) + " F");
  t.gras(true).taille(1, 2).lr("RESULTAT", fmt(D.net) + " F").taille(1, 1).gras(false);
  t.ligne("");
  t.centre("Resultat approximatif (hors cout des produits).");
  return t.fin();
}
async function rtImprimerPos(dateStr) {
  const D = rtDonnees(dateStr || getSelectedSalesDate());
  if (typeof posConnecte !== "function" || !posConnecte()) {
    alert("L'imprimante POS-80 n'est pas connectée.\n\nCaisse → « 🖨️ Imprimante de tickets » → « Connecter l'imprimante ».");
    return false;
  }
  if (pos.occupe) return false;
  pos.occupe = true;
  try { await posEnvoyer(rtTicketPos(D)); return true; }
  catch (e) { alert("⚠️ Impression impossible : " + (e.message || e) + "\n\nVérifie que la POS-80 est allumée, branchée et qu'il y a du papier."); return false; }
  finally { pos.occupe = false; }
}

// ---------- fenêtre au format ticket 80 mm ----------
function rtTicketHtml(D) {
  const esc = (v) => proEscape(v);
  const L = (g, d, cls = "") => `<div class="row ${cls}"><span>${g}</span><span>${d}</span></div>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rapport du jour ${esc(D.dateStr)} - ${esc(BOUTIQUE.nom)}</title>
<style id="page-size">@page { size: 80mm 300mm; margin: 0; }</style>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #000; }
  .ticket { width: 72mm; margin: 10px auto; background: #fff; padding: 4mm 3mm; font-size: 12px; line-height: 1.35; }
  .center { text-align: center; }
  .nom { font-size: 20px; font-weight: 900; letter-spacing: 1px; }
  .titre { font-size: 14px; font-weight: 800; margin-top: 2px; }
  .small { font-size: 11px; }
  .line { border-top: 1px dashed #000; margin: 6px 0; }
  .sect { font-weight: 800; margin-bottom: 2px; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .row span:last-child { text-align: right; white-space: nowrap; }
  .big { font-size: 15px; font-weight: 900; margin-top: 3px; }
  .prod { margin: 2px 0; }
  .prod .n { font-weight: 600; }
  .actions { display: flex; gap: 6px; margin-top: 10px; }
  .actions button { flex: 1; padding: 10px; font-size: 14px; border-radius: 8px; border: 1px solid #111; background: #111; color: #fff; cursor: pointer; }
  .actions button.pos { background: #fff; color: #111; }
  @media print { body { background: #fff; } .ticket { margin: 0; } .actions { display: none; } }
</style></head><body>
<div class="ticket">
  <div class="center"><div class="nom">${esc(BOUTIQUE.nom)}</div><div class="titre">RAPPORT DU JOUR</div>
    <div class="small">${esc(rtDateFr(D.dateStr))}</div>
    <div class="small">Imprimé le ${esc(new Date().toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))}</div></div>
  <div class="line"></div>
  <div class="sect">VENTES</div>
  ${L("Nombre de ventes", D.nbVentes)}${L("Clients", D.nbClients)}${L("Articles vendus", D.nbArticles)}
  ${L("Remises", fmt(D.remises) + " F")}${D.nbRemb ? L(`Remboursements (${D.nbRemb})`, fmt(D.montantRemb) + " F") : ""}
  ${L("Panier moyen", fmt(D.panier) + " F")}
  ${L("CHIFFRE D'AFFAIRES", fmt(D.ca) + " F", "big")}
  <div class="line"></div>
  <div class="sect">PAIEMENTS</div>
  ${L("💵 Espèces", fmt(D.paie.cash) + " F")}${L("📱 Wave", fmt(D.paie.wave) + " F")}${L("🟠 Orange Money", fmt(D.paie.orange) + " F")}${D.paie.autre ? L("Autre", fmt(D.paie.autre) + " F") : ""}
  <div class="line"></div>
  <div class="sect">PRODUITS VENDUS</div>
  ${D.produits.map((p) => `<div class="prod"><div class="n">${esc(p.nom)}</div>${L("&nbsp;&nbsp;× " + p.qte, fmt(p.montant) + " F")}</div>`).join("") || `<div class="small">Aucun détail produit.</div>`}
  <div class="line"></div>
  <div class="sect">FRAIS DU JOUR</div>
  ${D.frais.map((f) => L(`${esc(f.heure)} ${esc(f.motif || "Frais")}`, fmt(f.montant) + " F", "small")).join("") || `<div class="small">Aucun frais.</div>`}
  ${L("<strong>Total des frais</strong>", `<strong>${fmt(D.totalFrais)} F</strong>`)}
  <div class="line"></div>
  ${L("Ventes", fmt(D.ca) + " F")}${L("− Frais", fmt(D.totalFrais) + " F")}
  ${L("RÉSULTAT", fmt(D.net) + " F", "big")}
  <div class="small center" style="margin-top:4px;">Résultat approximatif (hors coût des produits).</div>
  <div class="actions">
    <button onclick="window.print()">🖨️ Imprimer</button>
    <button class="pos" onclick="try { (window.opener || window.parent).rtImprimerPos('${esc(D.dateStr)}'); } catch (e) { alert('Impression POS-80 impossible depuis cette fenêtre.'); }">🧾 POS-80</button>
  </div>
</div>
<script>
  function tailleTicket() {
    var t = document.querySelector(".ticket"), a = document.querySelector(".actions");
    if (!t) return;
    var px = t.getBoundingClientRect().height - (a ? a.getBoundingClientRect().height : 0);
    document.getElementById("page-size").textContent = "@page { size: 80mm " + (Math.ceil(px * 25.4 / 96) + 12) + "mm; margin: 0; }";
  }
  window.addEventListener("load", tailleTicket); window.addEventListener("beforeprint", tailleTicket); tailleTicket();
<\/script></body></html>`;
}

function rapportTicketDuJour() {
  const dateStr = getSelectedSalesDate();
  const D = rtDonnees(dateStr);
  if (!D.nbVentes && !D.frais.length) return alert("Aucune vente ni frais pour ce jour.");
  // POS-80 connectée et « Imprimer directement » coché : le ticket sort tout de suite
  if (typeof posReglages === "function" && posReglages().direct && typeof posConnecte === "function" && posConnecte()) {
    rtImprimerPos(dateStr);
    return;
  }
  const html = rtTicketHtml(D);
  const win = window.open("", "_blank", "width=420,height=820");
  if (!win) { if (typeof openTicketOverlay === "function") openTicketOverlay(html); else alert("Autorise les pop-up pour afficher le rapport."); return; }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

// ---------- bouton dans l'onglet Ventes (à côté du rapport A4) ----------
(function rtBouton() {
  const ajouter = () => {
    if (document.getElementById("rt-btn")) return;
    const a4 = document.querySelector('#view-ventes button[onclick*="openDailyReportForSelectedDate"]');
    if (!a4) return;
    const b = document.createElement("button");
    b.id = "rt-btn";
    b.className = "secondary-btn";
    b.type = "button";
    b.textContent = "🧾 Rapport du jour (ticket)";
    b.onclick = rapportTicketDuJour;
    a4.insertAdjacentElement("afterend", b);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ajouter); else ajouter();
})();
