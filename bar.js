// =====================================================================
// ================== 🧴 BAR AU ML : parfum, musc, thiouraye (15/12) ==================
// =====================================================================
// • Caisse : « Bar à Parfum », « Bar à Musc », « Bar à Thiouraye » (et leurs versions 10 ml…) ouvrent
//   la fenêtre « Composer le flacon » : on choisit une ou plusieurs références et leurs ml.
//   Le flacon peut être vendu pas tout à fait plein. Prix = prix du produit.
// • À la validation de la vente, les ml sont retirés des bouteilles (Google Sheets, feuilles Bar_…).
// • Onglet « Bar » : ce qu'il reste dans chaque bouteille, arrivages (+ ml), comptages (= ml),
//   nouvelles références, historique. Niveaux calculés tout seuls : ≥ 1 000 ml « 1L ou plus »,
//   < 1 000 ml « 0,5L », 0 ml « Rupture ». Référence « pas encore mesurée » : ancien niveau affiché.
// • Contenance d'un flacon : lue dans le nom du produit (« 10ml » → 10 ml), sinon 50 ml ; modifiable.
// • Sans internet : les mouvements attendent sur l'appareil et repartent tout seuls (jamais en double).
// • Si Code.gs n'a pas encore la partie « bar_ », la caisse marche comme avant (pas de composition).

const BAR_TYPES = {
  parfum: { label: "Parfum", ico: "🧴" },
  musc: { label: "Musc", ico: "🌸" },
  thiouraye: { label: "Thiouraye", ico: "🔥" }
};
const BAR_CACHE_KEY = "bsk_bar_cache";
const BAR_ATTENTE_KEY = "bsk_bar_attente";
const BAR_SEUIL_PLEIN = 1000; // ml : au-dessus = « 1L ou plus »
const BAR_COULEURS = ["#f97316", "#8b5cf6", "#0ea5e9", "#10b981", "#ec4899", "#eab308", "#64748b", "#ef4444"];

const bar = {
  refs: [], mvts: [], reglages: { contenances: {} },
  serveur: "?",        // ok | absent | offline
  charge: false,
  type: "parfum",      // onglet affiché
  recherche: "",
  // fenêtre « composer »
  produitId: null, compo: [], choisie: null, rechCompo: "",
  envoi: false
};

const barEsc = (s) => (typeof proEscape === "function" ? proEscape(s) : String(s ?? ""));
const barLire = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") || d; } catch (e) { return d; } };
const barEcrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const barId = (p) => p + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
const barApi = (action, payload) => stockJsonp(action, payload, 25000);
const barNorm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------- produits « bar » ----------
function barTypeProduit(p) {
  if (!p) return null;
  const k = barNorm(p.name);
  // ✅ 15/12 : « Remplissage 50ml / 30ml » puisent dans les mêmes bouteilles que le Bar à parfum
  if (k.includes("remplissage")) return k.includes("musc") ? "musc" : k.includes("thiouraye") ? "thiouraye" : "parfum";
  if (!/\bbar\b/.test(k)) return null;
  if (k.includes("parfum")) return "parfum";
  if (k.includes("musc")) return "musc";
  if (k.includes("thiouraye") || k.includes("thiourai") || k.includes("thioraye")) return "thiouraye";
  return null;
}
// formats par défaut (15/12) : parfum 50 ml, musc 30 ml, thiouraye 150 g
const BAR_FORMAT_DEFAUT = { parfum: 50, musc: 30, thiouraye: 150 };
const barU = (type) => (type === "thiouraye" ? "g" : "ml");
// ✅ 21/12 : jauge pleine (100 %) à : parfum 1 L, musc 250 ml, thiouraye 1 000 g
const BAR_JAUGE_PLEINE = { parfum: 1000, musc: 250, thiouraye: 1000 };
const barJauge = (r, q) => Math.max(0, Math.min(100, (Number(q) || 0) / (BAR_JAUGE_PLEINE[r && r.type] || 1000) * 100));
const barEstRemplissage = (p) => barNorm(p && p.name).includes("remplissage");
// ✅ 29/12 : produit vendu AU KILO (ex : « Bar à Thiouraye au kilo », 10 000 F le kg) :
// plusieurs références, 1 kg minimum, pas de maximum, prix = poids × prix du kilo
const BAR_KILO_MIN = 1000; // g
const barAuKilo = (p) => !!p && /\b(kilo|kg)\b/.test(barNorm(p.name)) && !!barTypeProduit(p);
const barKg = (g) => (Math.round((Number(g) || 0) / 10) / 100).toLocaleString("fr-FR") + " kg";
const barPrixKilo = (prixKg, g) => Math.round((Number(prixKg) || 0) * (Number(g) || 0) / 1000);
function barContenance(p) {
  const r = Number((bar.reglages.contenances || {})[p.id]);
  if (r > 0) return r;
  const m = String(p.name || "").match(/(\d+)\s*(ml|g|gr)\b/i);
  return m ? Number(m[1]) : BAR_FORMAT_DEFAUT[barTypeProduit(p)] || 50;
}
const barActif = () => bar.serveur === "ok" || (bar.serveur === "offline" && bar.charge);

// ---------- niveaux ----------
function barNiveau(r) {
  if (r.ml === null || r.ml === undefined) return ["inconnu", r.ancien === "out" ? "Rupture ?" : r.ancien === "half" ? "0,5L ?" : "À mesurer"];
  if (r.ml <= 0) return ["out", "Rupture"];
  if (r.ml < BAR_SEUIL_PLEIN) return ["half", "0,5L"];
  return ["full", "1L ou plus"];
}
function barCouleur(r) { const i = bar.refs.indexOf(r); return BAR_COULEURS[(i < 0 ? 0 : i) % BAR_COULEURS.length]; }
const barRefsType = (t) => bar.refs.filter((r) => r.actif && r.type === t);

// ancienne variable « perfumes » (badge du menu, bilan) : calculée à partir des bouteilles
function barMajPerfumes() {
  if (typeof perfumes === "undefined") return;
  perfumes = bar.refs.filter((r) => r.actif).map((r) => {
    const [k] = barNiveau(r);
    return { name: r.nom, level: k === "inconnu" ? (r.ancien || "full") : k };
  });
  if (typeof updateNavBadges === "function") updateNavBadges();
}

// ---------- mouvements (appliqués tout de suite sur l'appareil, envoyés ensuite) ----------
function barAppliquer(m) {
  const r = bar.refs.find((x) => x.id === m.ref);
  if (!r) return;
  const ml = Math.round(Number(m.ml) || 0);
  if (m.op === "set") r.ml = Math.max(0, ml);
  else if ((r.ml === null || r.ml === undefined) && ml < 0) r.ml = null;
  else r.ml = Math.max(0, (r.ml || 0) + ml);
}
function barSauverCache() { barEcrire(BAR_CACHE_KEY, { refs: bar.refs, mvts: bar.mvts.slice(-400), reglages: bar.reglages }); }

function barMouvements(liste) {
  if (!liste.length) return;
  const file = barLire(BAR_ATTENTE_KEY, []);
  liste.forEach((m) => {
    barAppliquer(m);
    const r = bar.refs.find((x) => x.id === m.ref);
    bar.mvts.push({ date: new Date().toISOString(), id: m.id, ref: m.ref, nom: r ? r.nom : "", type: r ? r.type : "", delta: m.op === "set" ? null : m.ml, apres: r ? r.ml : null, motif: m.motif, vente: m.vente || "", attente: true });
    file.push(m);
  });
  barEcrire(BAR_ATTENTE_KEY, file);
  barSauverCache();
  barMajPerfumes();
  barRendreSiVisible();
  barEnvoyer();
}

async function barEnvoyer() {
  if (bar.envoi || bar.serveur === "absent") return;
  let file = barLire(BAR_ATTENTE_KEY, []);
  if (!file.length) return;
  bar.envoi = true;
  try {
    while (file.length) {
      const paquet = file.slice(0, 8); // liens courts : 8 mouvements par envoi
      const r = await barApi("bar_mvt", { mvts: paquet });
      if (!r || !r.ok) { console.warn("Bar : mouvements refusés", r && r.error); break; }
      const recus = new Set(r.recus || []);
      file = barLire(BAR_ATTENTE_KEY, []).filter((m) => !recus.has(m.id));
      barEcrire(BAR_ATTENTE_KEY, file);
      if (Array.isArray(r.refs)) barPrendreRefs(r.refs);
      bar.mvts.forEach((m) => { if (recus.has(m.id)) delete m.attente; });
      bar.serveur = "ok";
      if (!recus.size) break;
    }
  } catch (e) {
    bar.serveur = bar.charge ? "offline" : bar.serveur;
  } finally {
    bar.envoi = false;
    barSauverCache();
    barMajPerfumes();
    barRendreSiVisible();
  }
}

// refs du serveur + mouvements pas encore confirmés (pour ne pas « perdre » une vente faite hors ligne)
function barPrendreRefs(refs) {
  bar.refs = refs.map((r) => ({ id: String(r.id), type: r.type || "parfum", nom: String(r.nom || ""), ml: r.ml === null || r.ml === "" || r.ml === undefined ? null : Number(r.ml) || 0, ancien: r.ancien || "", actif: r.actif !== false }));
  barLire(BAR_ATTENTE_KEY, []).forEach(barAppliquer);
}

async function barCharger() {
  try {
    const r = await barApi("bar_get", null);
    if (r && r.ok) {
      bar.serveur = "ok";
      bar.charge = true;
      barPrendreRefs(r.refs || []);
      const attente = barLire(BAR_ATTENTE_KEY, []);
      const idsAttente = new Set(attente.map((m) => m.id));
      bar.mvts = (r.mvts || []).concat(bar.mvts.filter((m) => m.attente && idsAttente.has(m.id)));
      bar.reglages = r.reglages && typeof r.reglages === "object" ? r.reglages : { contenances: {} };
      if (!bar.reglages.contenances) bar.reglages.contenances = {};
      barSauverCache();
      barEnvoyer();
    } else if (r && /unknown action/i.test(r.error || "")) {
      bar.serveur = "absent";
    }
  } catch (e) {
    bar.serveur = "offline";
  }
  if (bar.serveur === "absent") {
    // Code.gs pas encore à jour : l'ancien bar à parfum (niveaux à la main) reste utilisé pour le badge
    if (typeof barAncienFetch === "function") barAncienFetch();
  } else barMajPerfumes();
  barRendreSiVisible();
  if (typeof renderProductsForSale === "function" && !document.getElementById("view-caisse")?.classList.contains("hidden")) renderProductsForSale();
}

// =====================================================================
// CAISSE : fenêtre « Composer le flacon »
// =====================================================================
const barDispoBrut = (r) => (r.ml === null || r.ml === undefined ? Infinity : r.ml);
function barReserve(refId) {
  let s = 0;
  (typeof cart !== "undefined" ? cart : []).forEach((l) => (l.compo || []).forEach((c) => { if (c.ref === refId) s += c.ml; }));
  bar.compo.forEach((c) => { if (c.ref === refId) s += c.ml; });
  return s;
}
const barDispo = (r) => Math.max(0, barDispoBrut(r) - barReserve(r.id));
const barRempli = () => bar.compo.reduce((s, c) => s + c.ml, 0);
const barProduit = () => (typeof products !== "undefined" ? products : []).find((p) => p.id === bar.produitId);

function barOuvrir(productId) {
  const p = (products || []).find((x) => x.id === productId);
  if (!p) return;
  if (!bar.refs.some((r) => r.actif && r.type === barTypeProduit(p))) {
    alert(`Aucune référence de ${BAR_TYPES[barTypeProduit(p)].label.toLowerCase()} pour l'instant.\n\nAjoute-les dans Pro → 🧴 Bar.`);
    return;
  }
  bar.produitId = productId; bar.compo = []; bar.choisie = null; bar.rechCompo = "";
  let m = document.getElementById("bar-modal");
  if (!m) {
    m = document.createElement("div");
    m.id = "bar-modal";
    m.className = "modal bar-modal hidden";
    document.body.appendChild(m);
  }
  m.classList.remove("hidden");
  barDessinerCompo(true);
}
function barFermer() { document.getElementById("bar-modal")?.classList.add("hidden"); bar.compo = []; bar.choisie = null; }

function barDessinerCompo(complet) {
  const m = document.getElementById("bar-modal");
  const p = barProduit();
  if (!m || !p) return;
  const kilo = barAuKilo(p);
  const type = barTypeProduit(p), total = barRempli(), u = barU(type);
  // au kilo : la jauge va jusqu'au minimum (1 kg), puis jusqu'au poids choisi ; « reste » = ce qui manque pour 1 kg
  const C = kilo ? Math.max(BAR_KILO_MIN, total) : barContenance(p), reste = kilo ? Math.max(0, BAR_KILO_MIN - total) : C - total;
  const prixKg = typeof getPromoPrice === "function" ? getPromoPrice(p.price, p) : p.price;
  if (complet || !m.querySelector(".bar-compo-carte")) {
    m.innerHTML = `<div class="modal-content bar-compo-carte">
      <div class="bar-tete">
        <h3>${BAR_TYPES[type].ico} ${barEsc(p.name)} : ${kilo ? `${fmt(prixKg)} F le kilo, 1 kg minimum` : `${barEstRemplissage(p) ? "remplissage" : "flacon"} de ${C} ${u}`}</h3>
        <button type="button" class="secondary-btn small-btn" onclick="barFermer()">✕</button>
      </div>
      <p class="help-text" style="margin:4px 0 0;">${kilo ? "Choisis une ou plusieurs références (en grammes). Le total doit faire au moins 1 kg ; le prix suit le poids." : "Choisis une ou plusieurs références. Le flacon peut être vendu sans être tout à fait plein."}</p>
      <div class="bar-jauge" id="bar-jauge"></div>
      <div class="bar-total"><span id="bar-rempli"></span><span id="bar-reste"></span></div>
      <div id="bar-lignes"></div>
      <div class="bar-choix" id="bar-choix">
        <strong>➕ Ajouter une référence</strong>
        <input type="search" id="bar-rech" placeholder="🔍 Chercher une référence…" autocomplete="off" oninput="bar.rechCompo=this.value;barDessinerRefs()" />
        <div class="bar-refs" id="bar-refs"></div>
        <div class="help-text" id="bar-refs-info" style="margin:4px 0 0;"></div>
        <div id="bar-qte" class="hidden">
          <div style="margin-top:8px;"><strong id="bar-qte-nom"></strong> : combien de ${u} ?</div>
          <div class="bar-ml-btns" id="bar-ml-btns"></div>
          <div class="bar-qte-ligne">
            <input type="number" id="bar-ml" min="1" inputmode="numeric" placeholder="${u}" oninput="barMajEffet()" />
            <span>${u}</span>
            <button type="button" class="primary-btn small-btn" onclick="barAjouterLigne()">Ajouter</button>
          </div>
          <div class="bar-effet" id="bar-effet"></div>
        </div>
      </div>
      <div class="modal-actions" style="margin-top:12px;">
        <button type="button" class="primary-btn" id="bar-ok" style="margin-top:0;" onclick="barMettreAuPanier()"></button>
        <button type="button" class="secondary-btn" style="margin-top:0;" onclick="barFermer()">Annuler</button>
      </div>
    </div>`;
  }
  const couleurDe = (c) => barCouleur(bar.refs.find((r) => r.id === c.ref) || {});
  m.querySelector("#bar-jauge").innerHTML = bar.compo.map((c) => `<div style="width:${(c.ml / C) * 100}%;background:${couleurDe(c)}">${c.ml / C >= 0.16 ? c.ml + " " + u : ""}</div>`).join("");
  if (kilo) {
    m.querySelector("#bar-rempli").innerHTML = `Total : <strong class="${reste === 0 ? "ok" : ""}">${fmt(total)} g (${barKg(total)})</strong> → <strong>${fmt(barPrixKilo(prixKg, total))} F</strong>`;
    m.querySelector("#bar-reste").innerHTML = reste > 0 ? `Encore <strong>${fmt(reste)} g</strong> pour le minimum de 1 kg` : `<strong class="ok">✅ 1 kg minimum atteint</strong> (tu peux encore en ajouter)`;
  } else {
  m.querySelector("#bar-rempli").innerHTML = `Rempli : <strong class="${reste === 0 ? "ok" : ""}">${total} / ${C} ${u}</strong>`;
  m.querySelector("#bar-reste").innerHTML = reste > 0 ? `Reste à remplir : <strong>${reste} ${u}</strong>` : `<strong class="ok">✅ Plein</strong>`;
  }
  m.querySelector("#bar-lignes").innerHTML = bar.compo.map((c, i) => {
    const r = bar.refs.find((x) => x.id === c.ref);
    const d = r ? barDispo(r) : 0;
    return `<div class="bar-ligne"><span class="pastille" style="background:${couleurDe(c)}"></span>
      <div class="nom">${barEsc(c.nom)}<br><small>${d === Infinity ? "bouteille pas encore mesurée" : `il restera ${fmt(d)} ${u} dans la bouteille`}</small></div>
      <span class="ml">${c.ml} ${u}</span><button type="button" onclick="bar.compo.splice(${i},1);barDessinerCompo()">✕</button></div>`;
  }).join("");
  m.querySelector("#bar-choix").classList.toggle("hidden", !kilo && reste <= 0);
  const ok = m.querySelector("#bar-ok");
  if (kilo) {
    ok.disabled = total < BAR_KILO_MIN;
    ok.textContent = total <= 0 ? "Choisis au moins une référence" : total < BAR_KILO_MIN ? `Minimum 1 kg (encore ${fmt(reste)} g)` : `🛒 Mettre au panier : ${barKg(total)} = ${fmt(barPrixKilo(prixKg, total))} F`;
  } else {
  ok.disabled = total <= 0;
  ok.textContent = total <= 0 ? "Choisis au moins une référence" : reste > 0 ? `🛒 Mettre au panier (${total} ${u} sur ${C})` : "🛒 Mettre au panier";
  }
  barDessinerRefs();
  barDessinerQte();
}

function barDessinerRefs() {
  const box = document.getElementById("bar-refs");
  const p = barProduit();
  if (!box || !p) return;
  const q = barNorm(bar.rechCompo);
  const u = barU(barTypeProduit(p));
  // ✅ 15/12 : les références en rupture (0, ou déjà toutes prises dans le panier) ne sont pas proposées
  const tous = barRefsType(barTypeProduit(p)).filter((r) => !bar.compo.some((c) => c.ref === r.id));
  const dispo = tous.filter((r) => barDispo(r) > 0 && !(r.ml === null && r.ancien === "out"));
  const L = dispo.filter((r) => !q || barNorm(r.nom).includes(q)).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  const nbRupture = tous.length - dispo.length;
  box.innerHTML = L.map((r) => {
    const d = barDispo(r);
    return `<button type="button" class="bar-ref ${bar.choisie === r.id ? "choisie" : ""}" onclick="barChoisir('${barEsc(r.id)}')">
      <strong>${barEsc(r.nom)}</strong><br><small>${d === Infinity ? "❓ pas mesurée" : fmt(d) + " " + u}</small>
      <div class="mini"><div style="width:${d === Infinity ? 0 : barJauge(r, d)}%;background:${barCouleur(r)}"></div></div></button>`;
  }).join("") || `<p class="help-text">${q ? "Aucune référence trouvée." : "Aucune référence disponible."}</p>`;
  const info = document.getElementById("bar-refs-info");
  if (info) info.textContent = nbRupture ? `${nbRupture} référence(s) en rupture non affichée(s).` : "";
}
function barChoisir(id) {
  const r = bar.refs.find((x) => x.id === id);
  if (!r) return;
  bar.choisie = id;
  const pK = barProduit();
  const reste = barAuKilo(pK) ? (BAR_KILO_MIN - barRempli() > 0 ? BAR_KILO_MIN - barRempli() : 250) : barContenance(pK) - barRempli();
  const ml = document.getElementById("bar-ml");
  if (ml) ml.value = Math.min(reste, barDispo(r));
  barDessinerRefs();
  barDessinerQte();
  setTimeout(() => document.getElementById("bar-ml")?.focus(), 30);
}
function barDessinerQte() {
  const box = document.getElementById("bar-qte");
  if (!box) return;
  const r = bar.refs.find((x) => x.id === bar.choisie);
  if (!r) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const kilo = barAuKilo(barProduit());
  const C = kilo ? Infinity : barContenance(barProduit()), d = barDispo(r), u = barU(r.type);
  const reste = kilo ? Math.max(0, BAR_KILO_MIN - barRempli()) : C - barRempli();
  document.getElementById("bar-qte-nom").textContent = r.nom;
  const base = kilo ? [100, 250, 500, 1000] : C <= 10 ? [1, 2, 3, 5] : C <= 30 ? [5, 10, 15, 20] : C <= 60 ? [5, 10, 15, 20, 25, 30, 40] : [25, 50, 75, 100];
  const opts = [...new Set([...base, reste])].filter((x) => x > 0 && (kilo || x <= reste)).sort((a, b) => a - b);
  const v = Number(document.getElementById("bar-ml").value) || 0;
  document.getElementById("bar-ml-btns").innerHTML = opts.map((x) => `<button type="button" class="${x === v ? "actif" : ""}" ${x > d ? "disabled" : ""} onclick="document.getElementById('bar-ml').value=${x};barDessinerQte()">${x === reste ? `${x} ${u} (${kilo ? "pour 1 kg" : "tout le reste"})` : x + " " + u}</button>`).join("");
  barMajEffet();
}
function barMajEffet() {
  const el = document.getElementById("bar-effet");
  const r = bar.refs.find((x) => x.id === bar.choisie);
  if (!el || !r) return;
  const v = Number(document.getElementById("bar-ml").value) || 0, d = barDispo(r), u = barU(r.type);
  el.innerHTML = d === Infinity ? "Bouteille pas encore mesurée : fais un comptage dans Pro → 🧴 Bar."
    : v > d ? `<span class="text-neg">⚠️ Il ne reste que ${fmt(d)} ${u} de ${barEsc(r.nom)}.</span>`
    : v > 0 ? `${barEsc(r.nom)} : ${fmt(d)} ${u} → <strong>${fmt(d - v)} ${u}</strong> après cette vente` : "";
}
function barAjouterLigne() {
  const r = bar.refs.find((x) => x.id === bar.choisie);
  if (!r) return;
  const v = Math.round(Number(document.getElementById("bar-ml").value) || 0);
  const kilo = barAuKilo(barProduit());
  const reste = kilo ? Infinity : barContenance(barProduit()) - barRempli(), u = barU(r.type);
  if (v <= 0) return alert(`Indique un nombre de ${u}.`);
  if (v > reste) return alert(`Il ne reste que ${reste} ${u} à remplir.`);
  if (v > barDispo(r)) return alert(`Il ne reste que ${fmt(barDispo(r))} ${u} de ${r.nom}.`);
  bar.compo.push({ ref: r.id, nom: r.nom, ml: v });
  bar.choisie = null; bar.rechCompo = "";
  const rech = document.getElementById("bar-rech");
  if (rech) rech.value = "";
  barDessinerCompo();
}

function barMettreAuPanier() {
  const p = barProduit();
  const total = barRempli();
  if (!p || total <= 0) return;
  const kilo = barAuKilo(p);
  const C = kilo ? null : barContenance(p), u = barU(barTypeProduit(p));
  if (kilo && total < BAR_KILO_MIN) return alert(`Minimum 1 kg : il manque ${fmt(BAR_KILO_MIN - total)} g.`);
  // stock de flacons (le produit « Bar à … » garde son stock de flacons vides) ; au kilo : pas de flacon, pas de blocage
  const deja = cart.filter((i) => i.productId === p.id).reduce((s, i) => s + i.qty, 0);
  if (!kilo && !(typeof isServiceProduct === "function" && isServiceProduct(p)) && deja + 1 > (Number(p.stock) || 0)) {
    return alert(barEstRemplissage(p)
      ? `Le stock du produit « ${p.name} » est à ${p.stock}. Un remplissage n'utilise pas de flacon : mets son stock à 999999 dans Pro → 📦 Produits (comme Couture), il ne sera plus jamais bloqué.`
      : `Stock insuffisant : il ne reste que ${p.stock} flacon(s) « ${p.name} ».`);
  }
  let prix = typeof getPromoPrice === "function" ? getPromoPrice(p.price, p) : p.price;
  let gros = false;
  if (document.getElementById("wholesale-mode")?.checked) {
    if (typeof grosPret === "function" && !grosPret()) return;
    const propose = typeof grosPrixPropose === "function" ? grosPrixPropose(p) : p.price;
    const custom = Number(prompt(kilo ? `Prix du KILO (gros) pour ${p.name} (FCFA) :` : `Prix unitaire (gros) pour ${p.name} (FCFA) :`, propose));
    if (!custom || custom <= 0) return;
    prix = custom; gros = true;
  }
  if (kilo) {
    // prix de la ligne = poids × prix du kilo (quantité 1)
    cart.push({ productId: p.id, name: p.name, basePrice: barPrixKilo(p.price, total), price: barPrixKilo(prix, total), qty: 1, wholesale: gros, compo: bar.compo.map((c) => ({ ...c })), barType: barTypeProduit(p), barContenance: null, barKilo: true, barPrixKg: prix });
    barFermer();
    renderCart();
    return;
  }
  if (total < C && !confirm(`Pas plein : ${total} ${u} sur ${C} ${u}.\n\nLe mettre quand même au panier à ${fmt(prix)} FCFA ?`)) return;
  cart.push({ productId: p.id, name: p.name, basePrice: p.price, price: prix, qty: 1, wholesale: gros, compo: bar.compo.map((c) => ({ ...c })), barType: barTypeProduit(p), barContenance: C });
  barFermer();
  renderCart();
}

// ---------- ticket : composition de chaque flacon ----------
const BAR_TICKETS_KEY = "bsk_bar_tickets"; // { idVente: [texte | null, …] } (cet appareil, 300 dernières ventes)
function barTexteCompo(l) {
  const rempli = l.compo.reduce((s, c) => s + c.ml, 0);
  const u = barU(l.barType);
  if (l.barKilo) return l.compo.map((c) => `${c.ml} ${u} ${c.nom}`).join(" + ") + ` = ${barKg(rempli)} à ${fmt(l.barPrixKg)} F/kg`;
  return l.compo.map((c) => `${c.ml} ${u} ${c.nom}`).join(" + ") + (l.barContenance && rempli < l.barContenance ? ` (${rempli}/${l.barContenance} ${u})` : "");
}
function barNoterTicket(venteId, textes) {
  if (!textes.some(Boolean)) return;
  const t = barLire(BAR_TICKETS_KEY, {});
  t[String(venteId)] = textes;
  const cles = Object.keys(t);
  if (cles.length > 300) cles.slice(0, cles.length - 300).forEach((k) => delete t[k]);
  barEcrire(BAR_TICKETS_KEY, t);
}
// copie de la vente avec « Bar à Parfum : 30 ml Oud Royal + 20 ml Vanille » (la vente elle-même ne change pas)
function barVenteAvecCompo(sale) {
  if (!sale || !Array.isArray(sale.items)) return sale;
  const ids = [sale.saleId, sale.id].filter((x) => x !== undefined && x !== null && x !== "").map(String);
  const notes = barLire(BAR_TICKETS_KEY, {});
  let textes = ids.map((i) => notes[i]).find(Boolean);
  if (!textes) {
    // vente faite sur un autre appareil : on retrouve les ml dans l'historique des mouvements
    const mv = bar.mvts.filter((m) => ids.includes(String(m.vente)) && /^Vente/.test(m.motif || ""));
    if (!mv.length) return sale;
    const parProduit = {};
    mv.forEach((m) => {
      const nomProduit = String(m.motif).replace(/^Vente( à crédit)? : /, "").replace(/ \(\d+ (ml|g)\)$/, "");
      (parProduit[nomProduit] = parProduit[nomProduit] || []).push(`${Math.abs(Number(m.delta) || 0)} ${barU(m.type)} ${m.nom}`);
    });
    // (plusieurs flacons du même produit : tout est indiqué sous le 1er)
    textes = sale.items.map((i) => {
      const L = parProduit[i.name];
      if (!L) return null;
      delete parProduit[i.name];
      return L.join(" + ");
    });
  }
  if (!textes.some(Boolean)) return sale;
  return { ...sale, items: sale.items.map((i, k) => (textes[k] ? { ...i, name: `${i.name} : ${textes[k]}` } : i)) };
}

// ventes validées → ml retirés des bouteilles
function barApresVente(lignes, venteId, motifBase) {
  const mvts = [];
  lignes.forEach((l) => (l.compo || []).forEach((c) => {
    mvts.push({ id: barId("MV"), ref: c.ref, op: "delta", ml: -Math.round(c.ml), motif: `${motifBase || "Vente"} : ${l.name}${l.barContenance ? ` (${l.barContenance} ${barU(l.barType)})` : ""}`, vente: String(venteId || "") });
  }));
  barMouvements(mvts);
}

// ---------- branchements dans la caisse (sans toucher à app.js) ----------
(function barBrancher() {
  // 1) cartes produits : « Composer le flacon » à la place de « Ajouter au panier »
  if (typeof renderProductsForSale === "function") {
    const avant = renderProductsForSale;
    window.renderProductsForSale = function () {
      avant.apply(this, arguments);
      if (!barActif()) return;
      (products || []).forEach((p) => {
        const t = barTypeProduit(p);
        if (!t) return;
        const input = document.getElementById(`qty-${p.id}`);
        const carte = input && input.closest(".product-card");
        if (!carte) return;
        const label = input.closest("label");
        if (label) { const br = label.nextElementSibling; label.remove(); if (br && br.tagName === "BR") br.remove(); }
        const btn = carte.querySelector("button");
        if (btn) { btn.textContent = barAuKilo(p) ? `${BAR_TYPES[t].ico} Composer (au kilo, 1 kg min.)` : `${BAR_TYPES[t].ico} Composer (${barContenance(p)} ${barU(t)})`; btn.removeAttribute("onclick"); btn.onclick = () => barOuvrir(p.id); }
        carte.classList.add("bar-carte");
      });
    };
  }
  // 2) panier : composition sous chaque flacon
  if (typeof renderCart === "function") {
    const avant = renderCart;
    window.renderCart = function () {
      avant.apply(this, arguments);
      const box = document.getElementById("cart-list");
      if (!box || !cart.length) return;
      [...box.children].forEach((div, i) => {
        const l = cart[i];
        if (!l || !l.compo) return;
        const t = document.createElement("div");
        t.className = "bar-compo-panier";
        const rempli = l.compo.reduce((s, c) => s + c.ml, 0);
        t.textContent = "↳ " + barTexteCompo(l);
        div.appendChild(t);
      });
    };
  }
  // 3) validation de la vente (normale ou à crédit) → ml retirés
  if (typeof confirmSale === "function") {
    const avant = confirmSale;
    window.confirmSale = function () {
      const lignes = cart.filter((l) => l.compo && l.compo.length).map((l) => ({ ...l, compo: l.compo.map((c) => ({ ...c })) }));
      // ✅ composition de chaque ligne (même ordre que sale.items) : imprimée sur le ticket
      const textes = cart.map((l) => (l.compo && l.compo.length ? barTexteCompo(l) : null));
      const nbVentes = (typeof sales !== "undefined" ? sales : []).length;
      const nbCredits = (typeof credits !== "undefined" ? credits : []).length;
      const r = avant.apply(this, arguments);
      if (!lignes.length) return r;
      if (sales.length > nbVentes) {
        barNoterTicket(sales[sales.length - 1].id, textes);
        barApresVente(lignes, sales[sales.length - 1].id, "Vente");
      }
      else if (credits.length > nbCredits) barApresVente(lignes, credits[credits.length - 1].id, "Vente à crédit");
      return r;
    };
  }
  // 4) ticket de caisse : références et ml sous le nom du flacon
  if (typeof openReceiptWindow === "function") {
    const avant = openReceiptWindow;
    window.openReceiptWindow = function (sale) {
      try { return avant.call(this, barVenteAvecCompo(sale)); }
      catch (e) { console.warn("Ticket bar :", e); return avant.call(this, sale); }
    };
  }
  // 5) onglet « 🧴 Bar » dans Pro (même code que les autres sous-onglets)
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "bar-parfum")) {
    const i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "produits");
    PRO_SOUS_ONGLETS.splice(i >= 0 ? i + 1 : PRO_SOUS_ONGLETS.length, 0, { view: "bar-parfum", label: "🧴 Bar" });
  }
  if (typeof showView === "function") {
    const avantVue = showView;
    window.showView = function (viewName) {
      avantVue.apply(this, arguments);
      if (viewName === "bar-parfum" && typeof applyViewLock === "function" && applyViewLock("bar-parfum")) barRendreVue();
    };
  }
  if (typeof lockPro === "function") {
    const avantLock = lockPro;
    window.lockPro = function () { avantLock.apply(this, arguments); if (typeof applyViewLock === "function") applyViewLock("bar-parfum"); };
  }
  if (typeof updateNavBadges === "function") {
    const avantBadges = updateNavBadges;
    window.updateNavBadges = function () {
      avantBadges.apply(this, arguments);
      const n = bar.refs.filter((r) => r.actif && r.ml !== null && r.ml !== undefined && r.ml <= 0).length;
      document.querySelectorAll('.pro-subnav button[data-sub="bar-parfum"]').forEach((b) => {
        b.innerHTML = "🧴 Bar" + (n > 0 ? ` <span class="nav-badge">${n}</span>` : "");
      });
    };
  }
  // 6) chargement
  if (typeof fetchPerfumesFromSheet === "function") window.barAncienFetch = fetchPerfumesFromSheet;
  window.fetchPerfumesFromSheet = barCharger;
  window.renderPerfumeBar = barRendreVue;
})();

// =====================================================================
// ONGLET « BAR »
// =====================================================================
function barRendreSiVisible() {
  const v = document.getElementById("view-bar-parfum");
  if (v && !v.classList.contains("hidden")) barRendreVue();
  const m = document.getElementById("bar-modal");
  if (m && !m.classList.contains("hidden")) { barDessinerRefs(); }
}

function barVendu7j(refId) {
  const limite = Date.now() - 7 * 86400000;
  return bar.mvts.filter((m) => m.ref === refId && /^Vente/.test(m.motif || "") && new Date(m.date).getTime() >= limite)
    .reduce((s, m) => s + Math.abs(Number(m.delta) || 0), 0);
}

function barRendreVue() {
  const box = document.getElementById("bar-content");
  if (!box || (typeof isProUnlocked === "function" && !isProUnlocked())) return;
  if (box.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName) && box.dataset.rendu) return; // ne pas couper une saisie
  box.dataset.rendu = "1";
  if (bar.serveur === "absent") {
    box.innerHTML = `<p class="pro-error">⚠️ Le script Google (Code.gs) n'a pas encore le bar au ml : remplace Code.gs puis « Gérer les déploiements → ✏️ → Nouvelle version ».</p>`;
    return;
  }
  if (!bar.charge && !bar.refs.length) {
    box.innerHTML = bar.serveur === "offline"
      ? `<p class="pro-error">📴 Pas de connexion à Google Sheets.</p><button class="secondary-btn" onclick="barCharger()">🔄 Réessayer</button>`
      : `<p class="help-text">⏳ Chargement des bouteilles…</p>`;
    return;
  }
  const t = bar.type, u = barU(t);
  const refs = barRefsType(t);
  const q = barNorm(bar.recherche);
  const attente = barLire(BAR_ATTENTE_KEY, []).length;
  const compte = (k, L) => L.filter((r) => barNiveau(r)[0] === k).length;
  const mesurees = refs.filter((r) => r.ml !== null && r.ml !== undefined);
  const total = mesurees.reduce((s, r) => s + r.ml, 0);
  const contenances = [...new Set((products || []).filter((p) => barTypeProduit(p) === t && !barAuKilo(p)).map(barContenance))].sort((a, b) => b - a);
  const flaconRef = contenances[0] || BAR_FORMAT_DEFAUT[t] || 50;
  const ruptures = refs.filter((r) => barNiveau(r)[0] === "out"), bientot = refs.filter((r) => barNiveau(r)[0] === "half");
  const liste = refs.filter((r) => !q || barNorm(r.nom).includes(q))
    .sort((a, b) => (a.ml === null) - (b.ml === null) || (a.ml ?? 0) - (b.ml ?? 0) || a.nom.localeCompare(b.nom, "fr"));
  const histo = bar.mvts.filter((m) => m.type === t || (bar.refs.find((r) => r.id === m.ref) || {}).type === t).slice(-40).reverse();

  box.innerHTML = `
    <div class="bar-onglets">
      ${Object.entries(BAR_TYPES).map(([k, v]) => {
        const L = barRefsType(k), nOut = compte("out", L);
        return `<button type="button" class="${k === t ? "actif" : ""}" onclick="bar.type='${k}';bar.recherche='';barRendreVue()">${v.ico} ${v.label} <small>(${L.length})</small>${nOut ? ` <span class="bar-pastille-rouge">${nOut}</span>` : ""}</button>`;
      }).join("")}
    </div>
    ${bar.serveur === "offline" ? `<p class="pro-error">📴 Pas de connexion à Google Sheets : affichage de la dernière copie de cet appareil.</p>` : ""}
    ${attente ? `<p class="help-text">⏳ ${attente} mouvement(s) pas encore envoyé(s) à Google Sheets : ils partiront tout seuls. <button type="button" class="secondary-btn small-btn" onclick="barEnvoyer()">Réessayer</button></p>` : ""}

    <div class="dashboard-summary">
      <div class="card"><div class="label">${BAR_TYPES[t].ico} ${BAR_TYPES[t].label} en stock</div><div class="value">${fmt(total)} ${u}</div><div class="sub">≈ ${fmt(Math.floor(total / flaconRef))} × ${flaconRef} ${u}</div></div>
      <div class="card"><div class="label">🟢 1L ou plus</div><div class="value">${compte("full", refs)}</div></div>
      <div class="card"><div class="label">🟠 Bientôt vide</div><div class="value">${compte("half", refs)}</div></div>
      <div class="card"><div class="label">🔴 En rupture</div><div class="value">${compte("out", refs)}</div></div>
      ${compte("inconnu", refs) ? `<div class="card"><div class="label">❓ Pas encore mesurées</div><div class="value">${compte("inconnu", refs)}</div><div class="sub">fais un comptage (📏)</div></div>` : ""}
    </div>

    ${ruptures.length || bientot.length ? `<div class="perfume-alerts">
      <div class="alert-box out"><h3>🔴 En rupture (${ruptures.length})</h3><div>${ruptures.map((r) => `<span class="chip">${barEsc(r.nom)}</span>`).join("") || `<span class="help-text">Aucune rupture 👍</span>`}</div></div>
      <div class="alert-box half"><h3>🟠 Bientôt vide (${bientot.length})</h3><div>${bientot.map((r) => `<span class="chip">${barEsc(r.nom)} <small>${fmt(r.ml)} ${u}</small></span>`).join("") || `<span class="help-text">Rien à signaler</span>`}</div></div>
    </div>` : ""}

    <div class="bar-deux">
      <div class="payment-section">
        <h3>📦 Arrivage</h3>
        <p class="help-text" style="margin-top:0;">Choisis la référence et les ${u} reçus : ils s'ajoutent à ce qu'il reste dans la bouteille.</p>
        <label>Référence<select id="bar-arr-ref">${refs.slice().sort((a, b) => a.nom.localeCompare(b.nom, "fr")).map((r) => `<option value="${barEsc(r.id)}">${barEsc(r.nom)}${r.ml === null ? " (pas mesurée)" : ` (${fmt(r.ml)} ${u})`}</option>`).join("")}</select></label>
        <label>${u} reçus<input type="number" id="bar-arr-ml" min="1" step="50" inputmode="numeric" placeholder="Ex : 1000" /></label>
        <div class="bar-ml-btns">${[500, 1000, 2000, 5000].map((x) => `<button type="button" onclick="document.getElementById('bar-arr-ml').value=${x}">${fmt(x)} ${u}</button>`).join("")}</div>
        <button type="button" class="primary-btn" onclick="barArrivage()" ${refs.length ? "" : "disabled"}>➕ Ajouter l'arrivage</button>
      </div>
      <div class="payment-section">
        <h3>➕ Nouvelle référence (${BAR_TYPES[t].label.toLowerCase()})</h3>
        <label>Nom<input type="text" id="bar-new-nom" placeholder="Nom de la référence" /></label>
        <label>${u} dans la bouteille (facultatif)<input type="number" id="bar-new-ml" min="0" inputmode="numeric" placeholder="Ex : 1000" /></label>
        <button type="button" class="primary-btn" onclick="barNouvelleRef()">Ajouter</button>
      </div>
    </div>

    <h3>Ce qu'il reste dans chaque bouteille</h3>
    <input type="search" id="bar-rech-table" placeholder="🔍 Chercher une référence…" value="${barEsc(bar.recherche)}" oninput="bar.recherche=this.value;barRendreTable()" style="width:100%;margin-bottom:8px;" />
    <div id="bar-table">${barTableHtml(liste, contenances)}</div>

    <h3>Historique des mouvements</h3>
    <div class="bar-histo">${histo.map((m) => `<div><span>${barEsc(new Date(m.date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))} • ${barEsc(m.nom)} • ${barEsc(m.motif)}${m.attente ? " ⏳" : ""}</span>
      <span class="${m.delta > 0 ? "plus" : m.delta < 0 ? "moins" : ""}">${m.delta === null || m.delta === undefined ? "comptage" : (m.delta > 0 ? "+" : "") + fmt(m.delta) + " " + u}${m.apres !== null && m.apres !== undefined ? ` → ${fmt(m.apres)} ${u}` : ""}</span></div>`).join("") || `<p class="help-text">Aucun mouvement pour l'instant.</p>`}</div>

    <details class="payment-section" style="margin-top:12px;">
      <summary>⚙️ Contenance des flacons</summary>
      <p class="help-text">Lue dans le nom du produit (ex : « Bar à Parfum 10ml » → 10 ml), sinon : parfum 50 ml, musc 30 ml, thiouraye 150 g. Pour un autre format, crée le produit dans Pro → 📦 Produits (ex : « Bar à Musc 10ml »).</p>
      ${(products || []).filter((p) => barTypeProduit(p) && !barAuKilo(p)).map((p) => `<div class="bar-contenance"><span>${BAR_TYPES[barTypeProduit(p)].ico} ${barEsc(p.name)}</span>
        <input type="number" min="1" value="${barContenance(p)}" onchange="barChangerContenance(${p.id}, this.value)" inputmode="numeric" /> ${barU(barTypeProduit(p))}</div>`).join("") || `<p class="help-text">Aucun produit « Bar à … » dans la caisse.</p>`}
    </details>

    <p class="help-text" style="margin-top:12px;">Niveaux calculés tout seuls : 🟢 « 1L ou plus » à partir de 1 000 ${u}, 🟠 « 0,5L » en dessous, 🔴 « Rupture » à 0. Une référence en rupture n'est pas proposée en caisse.
      « Encore pour… » = nombre de flacons qu'on peut encore faire avec cette référence seule.</p>`;
}

function barTableHtml(liste, contenances) {
  const u = barU(bar.type);
  if (!liste.length) return `<div class="task-empty">Aucune référence${bar.recherche ? " trouvée" : ". Ajoute-en une ci-dessus"}.</div>`;
  const C = contenances.length ? contenances : [BAR_FORMAT_DEFAUT[bar.type] || 50];
  return `<div class="table-wrapper"><table class="bar-table"><thead><tr><th>Référence</th><th>Reste</th><th>Niveau</th><th>Vendu (7 j)</th><th>Encore pour…</th><th></th></tr></thead><tbody>
    ${liste.map((r) => {
      const [k, lib] = barNiveau(r);
      const id = barEsc(r.id);
      return `<tr class="${k === "inconnu" ? "" : "perfume-" + k}">
        <td data-label="Référence"><strong>${barEsc(r.nom)}</strong></td>
        <td data-label="Reste">${r.ml === null ? `<span class="help-text">❓ pas mesurée</span>` : `<div class="bar-bouteille"><div class="barre"><div style="width:${barJauge(r, r.ml)}%;background:${barCouleur(r)}"></div></div><strong>${fmt(r.ml)} ${u}</strong></div>`}</td>
        <td data-label="Niveau"><span class="bar-niv ${k}">${lib}</span></td>
        <td data-label="Vendu (7 j)">${barVendu7j(r.id) ? fmt(barVendu7j(r.id)) + " " + u : "—"}</td>
        <td data-label="Encore pour">${r.ml === null ? "—" : C.map((c) => `${fmt(Math.floor(r.ml / c))} × ${c} ${u}`).join("<br>")}</td>
        <td class="bar-actions">
          <button type="button" class="secondary-btn small-btn" title="Comptage : ce qui reste vraiment" onclick="barComptage('${id}')">📏 Comptage</button>
          <button type="button" class="secondary-btn small-btn" title="Renommer" onclick="barRenommer('${id}')">✏️</button>
          <button type="button" class="small-btn del-row" title="Supprimer" onclick="barSupprimer('${id}')">🗑️</button>
        </td></tr>`;
    }).join("")}
  </tbody></table></div>`;
}
function barRendreTable() {
  const q = barNorm(bar.recherche);
  const t = bar.type;
  const contenances = [...new Set((products || []).filter((p) => barTypeProduit(p) === t && !barAuKilo(p)).map(barContenance))].sort((a, b) => b - a);
  const liste = barRefsType(t).filter((r) => !q || barNorm(r.nom).includes(q))
    .sort((a, b) => (a.ml === null) - (b.ml === null) || (a.ml ?? 0) - (b.ml ?? 0) || a.nom.localeCompare(b.nom, "fr"));
  const el = document.getElementById("bar-table");
  if (el) el.innerHTML = barTableHtml(liste, contenances);
}

// ---------- actions de l'onglet ----------
function barArrivage() {
  const id = document.getElementById("bar-arr-ref")?.value;
  const ml = Math.round(Number(document.getElementById("bar-arr-ml")?.value) || 0);
  const r = bar.refs.find((x) => x.id === id);
  if (!r) return alert("Choisis la référence.");
  const u = barU(r.type);
  if (ml <= 0) return alert(`Indique le nombre de ${u} reçus.`);
  const avant = r.ml;
  if (avant === null && !confirm(`${r.nom} n'a pas encore été mesurée : on considère qu'elle était vide (0 ${u}).\n\nAjouter ${fmt(ml)} ${u} ?\n(Si elle n'était pas vide, fais ensuite un 📏 Comptage.)`)) return;
  barMouvements([{ id: barId("MV"), ref: r.id, op: "delta", ml, motif: "Arrivage" }]);
  document.activeElement?.blur?.();
  barRendreVue();
  alert(`📦 ${r.nom} : ${fmt(avant || 0)} ${u} → ${fmt(r.ml)} ${u}`);
}
function barComptage(id) {
  const r = bar.refs.find((x) => x.id === id);
  if (!r) return;
  const u = barU(r.type);
  const v = prompt(`📏 Comptage de « ${r.nom} »\n\nCombien de ${u} reste-t-il vraiment ?`, r.ml === null ? "" : r.ml);
  if (v === null || String(v).trim() === "") return;
  const ml = Math.round(Number(String(v).replace(",", ".")));
  if (!(ml >= 0)) return alert(`Nombre de ${u} invalide.`);
  barMouvements([{ id: barId("MV"), ref: r.id, op: "set", ml, motif: `Comptage (${r.ml === null ? "1re mesure" : `avant ${fmt(r.ml)} ${u}`})` }]);
}
async function barRefAction(donnees) {
  try {
    const r = await barApi("bar_ref", donnees);
    if (!r || !r.ok) throw new Error((r && r.error) || "Enregistrement impossible");
    barPrendreRefs(r.refs || []);
    barSauverCache();
    barMajPerfumes();
    barRendreVue();
    return true;
  } catch (e) {
    alert("⚠️ " + (e.message === "réseau" || e.message === "délai dépassé" ? "Pas de connexion à Google Sheets. Réessaie." : e.message));
    return false;
  }
}
async function barNouvelleRef() {
  const nom = (document.getElementById("bar-new-nom")?.value || "").replace(/\s+/g, " ").trim();
  const mlTxt = document.getElementById("bar-new-ml")?.value;
  if (!nom) return alert("Indique le nom de la référence.");
  if (barRefsType(bar.type).some((r) => barNorm(r.nom) === barNorm(nom))) return alert("Cette référence existe déjà.");
  document.activeElement?.blur?.();
  if (await barRefAction({ op: "ajouter", type: bar.type, nom, ml: mlTxt === "" ? "" : Math.max(0, Math.round(Number(mlTxt) || 0)) })) barCharger();
}
async function barRenommer(id) {
  const r = bar.refs.find((x) => x.id === id);
  if (!r) return;
  const nom = (prompt("Nouveau nom :", r.nom) || "").replace(/\s+/g, " ").trim();
  if (!nom || nom === r.nom) return;
  await barRefAction({ op: "renommer", id, nom });
}
async function barSupprimer(id) {
  const r = bar.refs.find((x) => x.id === id);
  if (!r) return;
  if (typeof requireDeletePassword === "function" && !(await requireDeletePassword(`Supprimer la référence « ${r.nom} » ?`))) return;
  await barRefAction({ op: "supprimer", id, code: PRO_PASSWORD });
}
async function barChangerContenance(productId, valeur) {
  const ml = Math.round(Number(valeur) || 0);
  if (ml <= 0) return barRendreVue();
  if (typeof isProUnlocked === "function" && !isProUnlocked()) {
    const ok = typeof requirePassword === "function" && await requirePassword({ title: "🔒 Contenance des flacons", message: "Entre le code pour changer la contenance.", confirmLabel: "Valider" });
    if (!ok) return barRendreVue();
  }
  const reglages = JSON.parse(JSON.stringify(bar.reglages || { contenances: {} }));
  reglages.contenances = reglages.contenances || {};
  reglages.contenances[productId] = ml;
  try {
    const r = await barApi("bar_reglages", { code: PRO_PASSWORD, reglages });
    if (!r || !r.ok) throw new Error((r && r.error) || "refusé");
    bar.reglages = r.reglages;
    barSauverCache();
    renderProductsForSale();
    barRendreVue();
  } catch (e) { alert("⚠️ Contenance non enregistrée : " + e.message); barRendreVue(); }
}

// ---------- styles ----------
(function barStyles() {
  const st = document.createElement("style");
  st.textContent = `
    .bar-modal .modal-content { width: min(560px, 94vw); max-height: 92vh; overflow: auto; }
    .bar-tete { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .bar-tete h3 { margin: 0; }
    .bar-jauge { height: 22px; border-radius: 999px; background: #f3f4f6; overflow: hidden; display: flex; border: 1px solid #e5e7eb; margin: 8px 0 4px; }
    .bar-jauge > div { height: 100%; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 11px; font-weight: 700; white-space: nowrap; overflow: hidden; }
    .bar-total { display: flex; justify-content: space-between; font-size: 14px; gap: 8px; flex-wrap: wrap; }
    .bar-total strong.ok { color: #15803d; }
    .bar-ligne { display: flex; gap: 8px; align-items: center; border: 1px solid #e5e7eb; border-radius: 10px; padding: 8px 10px; margin: 6px 0; }
    .bar-ligne .pastille { width: 14px; height: 14px; border-radius: 50%; flex: none; }
    .bar-ligne .nom { flex: 1; min-width: 0; }
    .bar-ligne small { color: #6b7280; }
    .bar-ligne .ml { font-weight: 800; font-size: 16px; }
    .bar-ligne button { border: none; background: #fee2e2; color: #b91c1c; border-radius: 8px; padding: 4px 8px; cursor: pointer; }
    .bar-choix { border: 1px dashed #f97316; border-radius: 12px; padding: 10px; margin-top: 10px; background: #fff7ed; }
    .bar-choix input[type=search] { width: 100%; margin-top: 6px; padding: 9px 10px; border-radius: 8px; border: 1px solid #d1d5db; box-sizing: border-box; }
    .bar-refs { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; margin-top: 6px; max-height: 230px; overflow: auto; }
    .bar-ref { text-align: left; border: 1px solid #e5e7eb; background: #fff; border-radius: 10px; padding: 8px; cursor: pointer; font-size: 13px; color: #111827; }
    .bar-ref.choisie { border-color: #f97316; box-shadow: 0 0 0 2px #fdba74; }
    .bar-ref[disabled] { opacity: .45; cursor: not-allowed; }
    .bar-ref .mini { height: 5px; background: #f3f4f6; border-radius: 4px; overflow: hidden; margin-top: 4px; }
    .bar-ref .mini div { height: 100%; }
    .bar-ml-btns { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
    .bar-ml-btns button { border: 1px solid #d1d5db; background: #fff; border-radius: 999px; padding: 6px 12px; cursor: pointer; font-weight: 600; color: #111827; }
    .bar-ml-btns button.actif { background: #f97316; color: #fff; border-color: #f97316; }
    .bar-ml-btns button[disabled] { opacity: .4; cursor: not-allowed; }
    .bar-qte-ligne { display: flex; gap: 6px; align-items: center; }
    .bar-qte-ligne input { width: 90px; padding: 8px; border-radius: 8px; border: 1px solid #d1d5db; }
    .bar-qte-ligne .primary-btn { margin: 0; }
    .bar-effet { font-size: 12px; color: #6b7280; margin-top: 6px; }
    .bar-compo-panier { font-size: 12px; color: #6b7280; margin: 0 0 4px 10px; }
    .bar-onglets { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
    .bar-onglets button { border: 1px solid #e5e7eb; background: #f9fafb; border-radius: 999px; padding: 8px 14px; font-weight: 700; cursor: pointer; color: #111827; }
    .bar-onglets button.actif { background: #111827; color: #fff; border-color: #111827; }
    .bar-pastille-rouge { background: #dc2626; color: #fff; border-radius: 999px; padding: 0 6px; font-size: 11px; }
    .bar-deux { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-top: 12px; }
    .bar-deux label { display: block; margin-bottom: 6px; }
    .bar-deux select, .bar-deux input, #bar-rech-table { width: 100%; box-sizing: border-box; padding: 9px 10px; border-radius: 8px; border: 1px solid #d1d5db; font-size: 15px; margin-top: 4px; }
    .bar-bouteille { display: flex; align-items: center; gap: 8px; min-width: 150px; }
    .bar-bouteille .barre { flex: 1; height: 12px; background: #f3f4f6; border-radius: 6px; overflow: hidden; border: 1px solid #e5e7eb; }
    .bar-bouteille .barre div { height: 100%; }
    .bar-niv { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .bar-niv.full { background: #dcfce7; color: #15803d; } .bar-niv.half { background: #ffedd5; color: #c2410c; }
    .bar-niv.out { background: #fee2e2; color: #b91c1c; } .bar-niv.inconnu { background: #f3f4f6; color: #6b7280; }
    .bar-actions { white-space: nowrap; }
    .bar-histo { font-size: 13px; max-height: 360px; overflow: auto; }
    .bar-histo div { padding: 5px 0; border-bottom: 1px dotted #e5e7eb; display: flex; justify-content: space-between; gap: 10px; }
    .bar-histo .plus { color: #15803d; font-weight: 700; white-space: nowrap; } .bar-histo .moins { color: #b91c1c; font-weight: 700; white-space: nowrap; }
    .bar-contenance { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
    .bar-contenance span { flex: 1; }
    .bar-contenance input { width: 80px; }
  `;
  document.head.appendChild(st);
})();

// ---------- démarrage ----------
(function barDemarrer() {
  const c = barLire(BAR_CACHE_KEY, null);
  if (c && Array.isArray(c.refs)) {
    bar.refs = c.refs;
    bar.mvts = Array.isArray(c.mvts) ? c.mvts : [];
    bar.reglages = c.reglages || { contenances: {} };
    bar.charge = true;
    bar.serveur = "offline"; // en attendant la réponse de Google Sheets
  }
  setInterval(() => { if (barLire(BAR_ATTENTE_KEY, []).length) barEnvoyer(); }, 30000);
  setInterval(() => { if (!document.hidden && bar.serveur !== "absent") barCharger(); }, 3 * 60000);
})();
