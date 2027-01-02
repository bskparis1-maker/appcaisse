// =====================================================================
// ================== 🗂️ ONGLETS PAR PERSONNE (Pro → Accès à l'app, 02/01/2027) ==================
// =====================================================================
// • Pro → 👥 Accès à l'app : pour chaque personne, « 🗂️ Onglets » = cases à cocher des onglets qu'elle peut voir.
//   Rien de coché / jamais réglé = tous les onglets (comme avant).
// • Quand cette personne est connectée, les autres onglets disparaissent du menu et ne peuvent pas être ouverts.
// • Luqman (code Pro) voit toujours tout.
// Enregistré dans Google Sheets, feuille « Acces », colonne « Onglets » (Code.gs du 02/01).
// Fichier chargé après acces.js (à la fin de index.html).

const ong = { edition: null };

// onglets du menu (lus dans la barre de navigation)
function ongListe() {
  return [...document.querySelectorAll("nav button[onclick^=\"showView('\"]")].map((b) => {
    const m = (b.getAttribute("onclick") || "").match(/showView\('([^']+)'\)/);
    return m ? { view: m[1], label: (b.dataset.ongLabel || b.textContent).replace(/\s+\d+$/, "").trim(), btn: b } : null;
  }).filter(Boolean);
}
const ongTexte = (L) => (L && L.length ? L : null);
const ongDeChaine = (s) => ongTexte(String(s || "").split(",").map((x) => x.trim()).filter(Boolean));

// onglets permis pour la personne connectée (null = tous)
function ongPermis() {
  if (typeof accesActif !== "function" || !accesActif()) return null;
  if (typeof isProUnlocked === "function" && isProUnlocked()) return null;
  const s = typeof accesSession === "function" ? accesSession() : null;
  if (!s || s.id === "patronne") return null;
  const p = (acces.liste || []).find((x) => x.id === s.id);
  const L = ongDeChaine(p && p.onglets);
  if (!L) return null;
  const existants = ongListe().map((o) => o.view);
  const ok = L.filter((v) => existants.includes(v));
  return ok.length ? ok : null;
}
// vue principale d'une vue (les sous-onglets de Pro dépendent de « pro »)
function ongVuePrincipale(v) {
  if (ongListe().some((o) => o.view === v)) return v;
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && PRO_SOUS_ONGLETS.some((o) => o.view === v)) return "pro";
  return v;
}
function ongAppliquer() {
  const P = ongPermis();
  ongListe().forEach((o) => {
    // garder le libellé d'origine (les badges comme « Livraisons 🛵 3 » changent le texte)
    if (!o.btn.dataset.ongLabel) o.btn.dataset.ongLabel = o.label;
    o.btn.classList.toggle("ong-cache", !!P && !P.includes(o.view));
  });
  if (!P) return;
  const visible = document.querySelector("section.view:not(.hidden)");
  const v = visible ? visible.id.replace(/^view-/, "") : "";
  if (v && !P.includes(ongVuePrincipale(v))) ongShowViewAvant(P[0]);
}

// ---------- blocage des onglets non permis ----------
let ongShowViewAvant = (v) => {};
(function ongBrancher() {
  if (typeof showView === "function") {
    const avant = showView;
    ongShowViewAvant = (v) => avant(v);
    window.showView = function (v) {
      const P = ongPermis();
      if (P && !P.includes(ongVuePrincipale(v))) return avant.call(this, P[0]);
      return avant.apply(this, arguments);
    };
  }
  ["accesOuvrirSession", "accesDeconnecter", "accesChargerListe", "accesVerifier"].forEach((nom) => {
    if (typeof window[nom] !== "function") return;
    const f = window[nom];
    window[nom] = function () {
      const r = f.apply(this, arguments);
      if (r && typeof r.then === "function") r.then(() => ongAppliquer()).catch(() => {});
      else ongAppliquer();
      return r;
    };
  });
  // ✅ connexion : les onglets de la personne arrivent avec son mot de passe (liste tout de suite à jour)
  if (typeof accesEntrer === "function") {
    const avantE = accesEntrer;
    window.accesEntrer = async function () { const r = await avantE.apply(this, arguments); try { await accesChargerListe(); } catch (e) {} ongAppliquer(); return r; };
  }
  // Pro → Accès : bouton « 🗂️ Onglets » pour chaque personne
  if (typeof renderAccesView === "function") {
    const avantR = renderAccesView;
    window.renderAccesView = function () { const r = avantR.apply(this, arguments); try { ongRendreAdmin(); } catch (e) { console.warn("Onglets :", e); } return r; };
  }
  setInterval(ongAppliquer, 3000);
  const st = document.createElement("style");
  st.textContent = `
    nav button.ong-cache { display: none !important; }
    .ong-resume { font-size: 12.5px; color: #4b5563; margin-top: 2px; }
    .ong-edition { flex-basis: 100%; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 8px 10px; }
    .ong-cases { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
    .ong-cases label { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #e5e7eb; background: #fff; border-radius: 8px; padding: 6px 10px; font-size: 14px; cursor: pointer; }
  `;
  document.head.appendChild(st);
  ongAppliquer();
})();

// =====================================================================
// Pro → 👥 Accès à l'app
// =====================================================================
function ongRendreAdmin() {
  const L = ongListe();
  (acces.admin || []).filter((p) => p.actif).forEach((p) => {
    const btnMdp = document.querySelector(`#acces-content button[onclick="accesEditer('${accesEsc(p.id)}','mdp')"]`);
    if (!btnMdp) return;
    const ligne = btnMdp.closest(".acces-ligne");
    const actions = btnMdp.parentElement;
    const choisis = ongDeChaine(p.onglets);
    // résumé sous le nom
    const nomBloc = ligne.firstElementChild;
    if (nomBloc && !nomBloc.querySelector(".ong-resume")) {
      const d = document.createElement("div");
      d.className = "ong-resume";
      d.textContent = "🗂️ " + (choisis ? L.filter((o) => choisis.includes(o.view)).map((o) => o.label).join(", ") : "Tous les onglets");
      nomBloc.appendChild(d);
    }
    if (!actions.querySelector(".ong-btn")) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "secondary-btn small-btn ong-btn";
      b.textContent = "🗂️ Onglets";
      b.onclick = () => { ong.edition = ong.edition === p.id ? null : p.id; renderAccesView(); };
      actions.insertBefore(b, actions.firstChild);
    }
    if (ong.edition === p.id && !ligne.querySelector(".ong-edition")) {
      const f = document.createElement("div");
      f.className = "ong-edition";
      f.innerHTML = `<strong>Onglets que ${accesEsc(p.nom)} peut voir</strong>
        <div class="ong-cases">${L.map((o) => `<label><input type="checkbox" class="ong-case" value="${accesEsc(o.view)}" ${!choisis || choisis.includes(o.view) ? "checked" : ""}> ${accesEsc(o.label)}</label>`).join("")}</div>
        <small class="help-text">Pro et B2B demandent toujours le code en plus. Tout coché = tous les onglets.</small>
        <div class="acces-actions" style="margin-top:6px;">
          <button type="button" class="primary-btn small-btn" onclick="ongEnregistrer('${accesEsc(p.id)}')">💾 Enregistrer</button>
          <button type="button" class="secondary-btn small-btn" onclick="ong.edition=null;renderAccesView()">Annuler</button>
        </div>`;
      ligne.appendChild(f);
    }
  });
}

async function ongEnregistrer(id) {
  const p = (acces.admin || []).find((x) => x.id === id);
  const L = ongListe().map((o) => o.view);
  const coches = [...document.querySelectorAll(".ong-edition .ong-case:checked")].map((c) => c.value);
  if (!coches.length) return alert("Coche au moins un onglet.");
  const valeur = coches.length === L.length ? "" : coches.join(",");
  const avant = ong.edition;
  ong.edition = null;
  const ok = await accesEnvoyer({ op: "onglets", id, onglets: valeur },
    `✅ ${p ? p.nom : ""} voit maintenant : ${valeur ? ongListe().filter((o) => coches.includes(o.view)).map((o) => o.label).join(", ") : "tous les onglets"}.\n\nSur ses appareils, le changement arrive dans les 5 minutes (ou à sa prochaine connexion).`);
  if (!ok) {
    ong.edition = avant;
    renderAccesView();
  }
}
