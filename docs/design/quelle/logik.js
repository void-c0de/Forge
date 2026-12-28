{
  let side2 = function() {
    const q = $("#suche").value.trim().toLowerCase(), L = $("#list");
    L.textContent = "";
    for (const p of [...proj].sort((a, b) => (b.z || 0) - (a.z || 0))) {
      const cs = p.c.filter((c) => !q || (c.t + p.n).toLowerCase().includes(q));
      if (q && !cs.length) continue;
      const auf = !p.zu || !!q, g = el("div", "fold" + (auf ? " auf" : "")), gi = el("div"), cz = el("span", "cz", String(p.c.length)), h = btn("pj" + (auf ? "" : " zu"), null, () => {
        p.zu = !p.zu;
        const a = !p.zu;
        h.setAttribute("aria-expanded", a);
        h.classList.toggle("zu", !a);
        h.querySelector(".fo").classList.toggle("auf", a);
        g.classList.toggle("auf", a);
      });
      h.innerHTML = fo(auf);
      h.setAttribute("aria-expanded", auf);
      h.append(el("span", "", p.n), cz);
      if (busy && p.c.some((c) => c.id == 1)) h.append(el("i", "ld2"));
      g.append(gi);
      if (p.n != OP) h.oncontextmenu = (e) => {
        e.preventDefault();
        menu2(e.clientX, e.clientY, [{ h: p.o?.[0]?.p || p.n }, ["plus", "Neuer Chat hier", "", () => {
          neuP = p.n;
          hierNeu = 1;
          $("#neu").click();
        }], ["foldplus", "Ordner verwalten …", "", () => projDlg2(p)], ["bg", "Im Explorer zeigen", "", no]]);
      };
      h.dataset.k = "p" + p.n;
      const hw = el("div", "pjw"), hp = btn("hpl", null, () => {
        neuP = p.n;
        hierNeu = 1;
        $("#neu").click();
      }, "Neuer Chat in " + p.n);
      hp.innerHTML = ic("plus");
      hp.title = p.n == OP ? "Neuer Chat ohne Projekt" : "Neuer Chat in " + p.n;
      hw.append(h, hp);
      L.append(hw, g);
      drop2(h, p);
      for (const c of cs) {
        const r = el("div", "chat" + (c.id == cur && view == "chat" ? " on" : "") + (busy && c.id == 1 ? " run" : ""));
        r.tabIndex = 0;
        r.draggable = true;
        r.dataset.k = "c" + c.id;
        r.setAttribute("role", "button");
        r.append(el("span", "st"));
        if (c.edit) {
          const i = el("input", "ren");
          i.value = c.t;
          i.setAttribute("aria-label", "Name des Chats");
          const ok = (s) => {
            if (!c.edit) return;
            c.edit = 0;
            if (s && i.value.trim()) c.t = i.value.trim();
            draw2(1);
          };
          i.onclick = (e) => e.stopPropagation();
          i.onkeydown = (e) => {
            e.stopPropagation();
            if (e.key == "Enter") ok(1);
            if (e.key == "Escape") ok(0);
          };
          i.onblur = () => ok(1);
          r.append(i);
          r.draggable = false;
          setTimeout(() => {
            i.focus();
            i.select();
          });
        } else {
          const w = el("span", "w"), a = c.pm ? tot(1) : c.a, d = c.pm ? tot(2) : c.d;
          if (a && c.id == cur && view == "chat") w.append(pm2(a, d, "s" + c.id));
          r.title = c.t + "\n" + (a ? `+${a}${d ? " −" + d : ""} · ` : "") + c.w;
          r.append(el("span", "t", c.t), w);
          const m = btn("more", null, () => {
            const b = m.getBoundingClientRect();
            cmenu2(c, b.right, b.bottom + 4);
          }, "Mehr zu " + c.t);
          m.innerHTML = ic("dots");
          r.append(m);
          r.onclick = () => {
            cur = c.id;
            view = "chat";
            $("#side").classList.remove("open");
            doors2();
            draw2();
          };
          r.onkeydown = (e) => {
            if (e.target != r) return;
            if (e.key == "Enter") r.click();
            if (e.key == "F2") {
              c.edit = 1;
              side2();
            }
            if (e.key == "Delete") kill2(c);
          };
          r.ondblclick = () => {
            c.edit = 1;
            side2();
          };
        }
        r.oncontextmenu = (e) => {
          e.preventDefault();
          cmenu2(c, e.clientX, e.clientY);
        };
        r.ondragstart = (e) => e.dataTransfer.setData("text/plain", c.id);
        drop2(r, p);
        gi.append(r);
      }
    }
    if (!L.children.length) L.append(el("div", "pj", "Nichts gefunden"));
    else if (!q) {
      const b = btn("pj np", null, () => projDlg2());
      b.innerHTML = ic("foldplus");
      b.append(el("span", "", "Neues Projekt"));
      L.append(b);
    }
  }, drop2 = function(e, p) {
    e.ondragover = (v) => {
      v.preventDefault();
      e.classList.add("drop");
    };
    e.ondragleave = () => e.classList.remove("drop");
    e.ondrop = (v) => {
      v.preventDefault();
      e.classList.remove("drop");
      move2(+v.dataTransfer.getData("text/plain"), p);
    };
  }, move2 = function(id, p) {
    const f = chat(id);
    if (!f || f.p == p) return;
    const at3 = f.p.c.indexOf(f.c), from3 = f.p;
    from3.c.splice(at3, 1);
    p.c.unshift(f.c);
    draw2(1);
    toast2(`Nach „${p.n}“ verschoben`, "Rückgängig", () => {
      p.c.splice(p.c.indexOf(f.c), 1);
      from3.c.splice(at3, 0, f.c);
      draw2(1);
    });
  }, kill2 = function(c) {
    const f = chat(c.id), at3 = f.p.c.indexOf(c), was = cur == c.id && view == "chat";
    f.p.c.splice(at3, 1);
    if (was) view = "neu";
    draw2(!was);
    toast2("Chat gelöscht", "Rückgängig", () => {
      f.p.c.splice(at3, 0, c);
      if (was) {
        cur = c.id;
        view = "chat";
      }
      draw2(!was);
    });
  }, cmenu2 = function(c, x, y) {
    const f = chat(c.id);
    menu2(x, y, [["pen", "Umbenennen", "F2", () => {
      c.edit = 1;
      side2();
    }], ["move", "Verschieben nach …", "", () => menu2(x, y, [{ h: "Verschieben nach" }, ...proj.filter((p) => p != f.p).map((p) => ["folder", p.n, "", () => move2(c.id, p)]), 0, ["foldplus", "Neues Projekt …", "", () => projDlg2(null, (p) => move2(c.id, p))]])], ["pin", "Oben anheften", "", () => {
      f.p.c.splice(f.p.c.indexOf(c), 1);
      f.p.c.unshift(c);
      side2();
    }], 0, ["trash", "Löschen", "Entf", () => kill2(c)]]);
  }, close2 = function() {
    pop?.remove();
    pop = null;
    V?.nl.querySelector(".hl.leise")?.remove();
    document.querySelectorAll("#stat [aria-expanded]").forEach((b) => b.removeAttribute("aria-expanded"));
    document.querySelector(".leiste .fo")?.classList.remove("auf");
  }, place2 = function(x, y, upw) {
    document.body.append(pop);
    const w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(12, Math.min(x, innerWidth - w - 12)) + "px";
    pop.style.top = Math.max(12, Math.min(upw ? y - h : y, innerHeight - h - 12)) + "px";
  }, menu2 = function(x, y, items, upw) {
    close2();
    pop = el("div", "pop");
    pop.setAttribute("role", "menu");
    for (const i of items) {
      if (i === 0) {
        pop.append(el("hr"));
        continue;
      }
      if (i.h) {
        pop.append(el("div", "hd", i.h));
        continue;
      }
      const [n, t, key, fn, sel2, sub] = i;
      const b = btn("mi" + (sel2 ? " sel" : ""), null, () => {
        close2();
        fn();
      });
      b.setAttribute("role", "menuitem");
      b.innerHTML = n ? ic(n) : "";
      const s = el("span", "", t);
      if (sub) s.append(el("span", "sub", sub));
      b.append(s);
      if (sel2 || key) {
        const q = el("span", "k", key || "");
        if (sel2) q.innerHTML = ic("check");
        b.append(q);
      }
      pop.append(b);
    }
    place2(x, y, upw);
    pop.querySelector("button")?.focus();
  }, toast2 = function(t, l, f) {
    $(".toast")?.remove();
    const d = el("div", "toast");
    d.setAttribute("role", "status");
    d.append(el("span", "", t));
    if (l) d.append(btn("", l, () => {
      d.remove();
      f();
    }));
    ($("#dock").hidden ? $("#main") : $("#dock")).prepend(d);
    clearTimeout(tt);
    tt = setTimeout(() => d.remove(), 6e3);
  }, md2 = function(e, t) {
    t.split("`").forEach((x, i) => e.append(i % 2 ? el("code", "", x) : x));
    return e;
  }, diff2 = function(i) {
    const d = el("div", "dif");
    for (const [c, t] of Array.isArray(i) ? i : D[i].slice(3)) d.append(el("div", c.trim(), t));
    return d;
  }, num2 = function(cls, sign, to, key, o = {}) {
    const e = el("span", cls, sign + to), alt = key ? SEEN[key] : null;
    if (RM.matches || alt === to) return e;
    const n = String(to), neu = alt == null, vor2 = neu ? "" : String(alt).slice(-n.length), runter = neu ? !!o.runter : to < alt, cols = [];
    e.textContent = "";
    e.className = cls + " roll" + (neu ? " leer" : "");
    e.setAttribute("role", "img");
    e.setAttribute("aria-label", sign + to);
    if (sign) e.append(el("span", "sg", sign));
    [...n].forEach((c, i) => {
      const b = +c, last2 = i == n.length - 1, a = vor2[i - (n.length - vor2.length)], q = [];
      if (a == null) {
        q.push("");
        const w2 = i == 0 ? b : 9;
        for (let k2 = w2 - (i == 0 && n.length > 1 ? 1 : 0); k2 > 0; k2--) q.push((b - k2 + 10) % 10);
        q.push(b);
      } else {
        let k2 = runter ? (+a - b + 10) % 10 : (b - a + 10) % 10;
        if (last2 && Math.abs(to - alt) >= 10) k2 += 10;
        for (let m = 0; m <= k2; m++) q.push(((runter ? +a - m : +a + m) % 10 + 20) % 10);
      }
      const w = el("span", "dg"), z = el("span"), len = q.length - 1;
      if (len) q.push((b + (runter ? 9 : 1)) % 10);
      if (runter) q.reverse();
      for (const x of q) z.append(el("i", "", x === "" ? " " : String(x)));
      const y = (k2) => `translateY(${-1.4 * k2}em)`;
      z.style.transform = y(runter ? q.length - 1 : 0);
      w.append(z);
      e.append(w);
      cols.push([z, y(runter && len ? 1 : len), 740 + i * 190]);
    });
    e.los = () => {
      if (key) SEEN[key] = to;
      e.classList.remove("leer");
      e.parentNode?.classList.remove("mit");
      for (const [z, y, t] of cols) {
        z.style.transitionDuration = t + "ms";
        z.style.transform = y;
      }
      setTimeout(() => {
        e.textContent = sign + to;
        e.className = cls;
        e.removeAttribute("role");
        e.removeAttribute("aria-label");
      }, cols.at(-1)[2] + 60);
    };
    IO.observe(e);
    return e;
  }, pm2 = function(a, d, key) {
    const s = el("span", "pm");
    if (a) s.append(num2("plus", "+", a, key && key + "+"));
    if (d) s.append(" ", num2("minus", "−", d, key && key + "-", { runter: 1 }));
    return s;
  }, erg2 = function(r, key) {
    let m;
    if (/^\+\d/.test(r)) {
      const [a, z] = r.split(" ");
      return pm2(+a.slice(1), z ? +z.slice(1) : 0, key);
    }
    if (m = /^(\d+)( (?:Tests? )?(?:grün|rot)\b.*)$/.exec(r)) {
      const s = el("span", "pm");
      const z = num2("", "", +m[1], key, { runter: /rot/.test(m[2]) });
      if (z.los) s.classList.add("mit");
      s.append(z, m[2]);
      return s;
    }
    return document.createTextNode(r);
  }, bars2 = function(a, d, mx, i = 0) {
    const q = el("span", "pb2");
    for (const [v, c] of [[a, "--ok"], [d, "--bad"]]) if (v) {
      const b = el("i");
      b.style.cssText = `width:${RM.matches ? v / mx * 100 : 0}%;background:var(${c})`;
      b.style.transitionDelay = i * 70 + (c == "--bad" ? 160 : 0) + "ms";
      q.append(b);
      requestAnimationFrame(() => requestAnimationFrame(() => b.style.width = v / mx * 100 + "%"));
    }
    return q;
  }, box2 = function(I, i) {
    const b = el("div", "lb"), m = el("img"), c = el("div", "lc"), show3 = () => {
      m.src = I[i].src;
      m.alt = I[i].t;
      m.style.aspectRatio = I[i].w + "/" + I[i].h;
      c.firstChild.textContent = `${I[i].t} · ${I[i].w} × ${I[i].h}` + (I.length > 1 ? ` · ${i + 1} von ${I.length}` : "");
    }, go = (n) => {
      i = (i + n + I.length) % I.length;
      show3();
    }, off = () => {
      b.remove();
      removeEventListener("keydown", key, true);
    }, key = (e) => {
      if (e.key == "Escape") off();
      else if (e.key == "ArrowRight") go(1);
      else if (e.key == "ArrowLeft") go(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    b.setAttribute("role", "dialog");
    b.setAttribute("aria-label", "Bild");
    c.append(el("span"));
    if (I.length > 1) c.append(btn("sbtn", "Zurück", () => go(-1)), btn("sbtn", "Weiter", () => go(1)));
    c.append(btn("sbtn", "In der Vorschau öffnen", () => {
      off();
      open2("Vorschau");
    }), btn("sbtn", "Schließen", off));
    b.onclick = (e) => {
      if (e.target == b) off();
    };
    b.append(m, c);
    document.body.append(b);
    addEventListener("keydown", key, true);
    show3();
    c.lastChild.focus();
  }, gelesen2 = function([n, ges, from3, ls]) {
    const c = el("div", "dif"), row = (z, t, g) => {
      const r = el("div", g ? "g" : "");
      r.append(el("span", "ln", z), t);
      c.append(r);
    }, vor2 = from3 - 1, nach = ges - vor2 - ls.length;
    if (vor2) row("", `… ${vor2} Zeilen davor`, 1);
    ls.forEach((t, j) => row(from3 + j, t));
    if (nach) row("", `… ${nach} weitere Zeilen`, 1);
    return c;
  }, inhalt2 = function(o, now) {
    if (o.v) return VIEW[o.v[0]](o.v[1]);
    if (o.read) return gelesen2(o.read);
    if (o.diff != null) return diff2(o.diff);
    if (o.img) {
      const g = el("div", "sh");
      o.img.forEach((n, i) => {
        const x = SHOTS[n], b = btn("shot" + (x.h > x.w ? " hoch" : ""), null, () => box2(o.img.map((j) => SHOTS[j]), i), x.t + " groß ansehen"), m = el("img");
        m.src = x.src;
        m.alt = x.t;
        b.append(m, el("span", "", x.t), el("span", "dim", `${x.w} × ${x.h}`));
        g.append(b);
      });
      return g;
    }
    if (o.d) return VIEW.text({ x: o.d.split("\n\n") });
    const [, v, t, z] = o.s;
    return VIEW.kv({ list: [[v, t || "läuft", 1], ...z && !now ? [["Ergebnis", z]] : [["Stand", "Läuft noch, das Ergebnis erscheint hier"]]] });
  }, step2 = function(o, now) {
    const [n, v0, t, r0] = o.s, v = now ? JETZT[v0] || v0 : v0, r = now ? "" : r0, can = !(now && o.bg), b = el(can ? "button" : "div", "s" + (now ? " now" : ""));
    b.innerHTML = ic(n);
    b.append(el("span", "", v), el("span", "o" + (o.m ? " m" : ""), t || (n == "think" ? o.d : "")));
    const q = el("span", "r" + (now ? "" : o.bad ? " err" : o.ok ? " good" : ""));
    if (!now && o.neu && o.ok) b.firstChild.classList.add("zeichnet");
    q.append(erg2(r, o.neu ? 0 : o.k));
    b.append(q);
    if (["file", "pen"].includes(n) && t) b.oncontextmenu = (e) => {
      e.preventDefault();
      fmenu2(o.f || t, e.clientX, e.clientY, 1);
    };
    if (can) {
      const cv = el("span", "cv");
      cv.innerHTML = ic("down");
      b.append(cv);
      b.setAttribute("aria-expanded", "false");
      b.onclick = () => {
        const nx = b.nextSibling;
        if (nx?.classList?.contains("det")) {
          nx.remove();
          b.setAttribute("aria-expanded", "false");
          return;
        }
        const d = el("div", "det");
        d.append(inhalt2(o, now));
        b.after(d);
        b.setAttribute("aria-expanded", "true");
        d.scrollIntoView({ block: "nearest" });
      };
    }
    if (o.img && !now) {
      const I = o.img.map((i) => SHOTS[i]), t2 = el("span", "ths");
      if (I.length > 3) t2.append(num2("", "+", I.length - 3, o.k && o.k + "b"));
      I.slice(0, 3).forEach((x, i) => {
        const w = el("span", "th"), m = el("img");
        m.src = x.src;
        m.alt = "";
        w.title = `${x.t}, ${x.w} × ${x.h}`;
        w.onclick = (e) => {
          e.stopPropagation();
          box2(I, i);
        };
        w.append(m);
        t2.append(w);
      });
      q.classList.add("im");
      const z = [...new Set(I.map((x) => `${x.w} × ${x.h}`))];
      q.append(el("span", "sz", z.length < 3 ? z.join(", ") : I.length + " Bilder"), t2);
    }
    return b;
  }, liveStep2 = function(s, lines, push, ok) {
    const cv = el("span", "cv");
    cv.innerHTML = ic("down");
    s.append(cv);
    s.classList.add("can");
    s.tabIndex = 0;
    s.setAttribute("role", "button");
    s.setAttribute("aria-expanded", "false");
    let t0 = performance.now(), d = null;
    const tick = () => {
      if (!s.isConnected || !ok()) {
        d?.remove();
        return;
      }
      const sec = (performance.now() - t0) / 1e3;
      s.querySelector(".r").textContent = sec >= 1 ? Math.floor(sec) + " Sek." : "";
      if (d) {
        const S = $("#scroll"), low2 = S.scrollHeight - S.scrollTop - S.clientHeight < 140;
        d.firstChild.textContent = lines.slice(0, 1 + Math.floor(sec * 2.2)).join("\n");
        if (low2) S.scrollTop = 1e6;
      }
      setTimeout(tick, 200);
    };
    const flip = () => {
      if (d) {
        d.remove();
        d = null;
      } else {
        d = el("div", "det");
        d.append(el("pre", ""));
        const a = el("div", "acts");
        a.append(btn("sbtn", "In den Hintergrund", () => {
          d.remove();
          push();
        }), btn("sbtn", "Schritt abbrechen", no));
        d.append(a);
        s.after(d);
        $("#scroll").scrollTop = 1e6;
      }
      s.setAttribute("aria-expanded", !!d);
      tick();
    };
    s.onclick = flip;
    s.onkeydown = (e) => {
      if (e.key == "Enter") flip();
    };
    tick();
  }, endRow2 = function(sec, list, tests, key) {
    const e = el("div", "end"), h = el("div", "eh");
    h.append(el("span", "", "Fertig in " + sec), tests ? gut(tests, key) : "", btn("lk", "Statistik", () => open2("Analyse")));
    const a = list.reduce((s, f) => s + f[1], 0), d = list.reduce((s, f) => s + f[2], 0), g = btn("eg", null, () => {
      const o = fs.hidden;
      fs.hidden = !o;
      g.setAttribute("aria-expanded", o);
      if (o) {
        fill();
        fs.scrollIntoView({ block: "nearest" });
      }
    }), fs = el("div"), cv = el("span", "cv");
    fs.hidden = true;
    g.setAttribute("aria-expanded", "false");
    cv.innerHTML = ic("down");
    const gd = el("span"), gz = num2("", "", list.length, key && key + "d");
    gd.style.transition = "opacity .2s";
    if (gz.los) gd.classList.add("mit");
    gd.append(gz, (list.length > 1 ? " Dateien" : " Datei") + " geändert");
    g.append(gd, pm2(a, d, key), cv);
    const mx = Math.max(...list.map((f) => f[1] + f[2]));
    h.children[0].after(g);
    e.append(h, fs);
    const fill = () => {
      fs.textContent = "";
      list.forEach((f, i) => {
        const b = btn("fl", null, () => {
          oFile = D.findIndex((x) => x[0] == f[0]);
          open2("Änderungen");
        });
        b.append(el("span", "m", f[0]), pm2(f[1], f[2]), bars2(f[1], f[2], mx, i));
        b.oncontextmenu = (e2) => {
          e2.preventDefault();
          fmenu2(f[0], e2.clientX, e2.clientY, 1);
        };
        fs.append(b);
      });
    };
    return e;
  }, thread3 = function() {
    const c = el("div", "col");
    c.id = "c1";
    for (const o of LOG) {
      if (o.me) c.append(el("div", "me", o.me));
      else if (o.p) c.append(md2(el("div", "p"), o.p));
      else if (o.s) {
        if (o.v?.[0] == "mem" && !M.some((m) => m.id == o.v[1])) continue;
        o.k ??= "a" + LOG.indexOf(o);
        c.append(step2(o));
      } else c.append(endRow2("2 Min. 14 Sek.", [["test/zeit.test.ts", 22, 0], ["src/zeit.ts", 14, 8], ["src/verlauf.ts", 3, 5]], 49, "aE"));
    }
    for (const n of extra) c.append(n);
    return c;
  }, from2 = function(L) {
    const c = el("div", "col");
    for (const o of L) c.append(o.me ? el("div", "me", o.me) : o.p ? md2(el("div", "p"), o.p) : o.s ? step2((o.k ??= "b" + L.indexOf(o), o)) : endRow2(...o.end2, "bE"));
    return c;
  }, own2 = function() {
    if (cur == 2) return from2(LOG2);
    if (cur == 6) return from2(LOG6);
    if (cur == 3) {
      const da = wurzeln().some((w) => w.n == "design-system");
      return from2([...LOG3, ...da ? LOG3J : frage3 == "nein" ? LOG3N : []]);
    }
    const c = el("div", "col"), m = chat(cur).c;
    const me0 = el("div", "me");
    me0.append(zitBlock(m.z), m.q ?? m.t + "?");
    c.append(me0, md2(el("div", "p"), m.q ? "Im Entwurf antwortet kein Modell. Dein Auftrag liegt aber schon als eigener Chat in der Liste, und ein laufender Auftrag arbeitet dabei weiter." : "Dieser Chat ist im Entwurf leer. Ausgearbeitet sind die ersten beiden unter `wetter-app`."));
    return c;
  }, top2 = function() {
    const T2 = $("#top");
    T2.textContent = "";
    baumNeu2();
    if (view == "chat") {
      const f = chat(cur), t = btn("ttl", f.c.t, () => {
        const i = el("input", "ren");
        i.value = f.c.t;
        i.style.maxWidth = "420px";
        i.setAttribute("aria-label", "Name des Chats");
        const ok = (s) => {
          if (s && i.value.trim()) f.c.t = i.value.trim();
          i.onblur = null;
          draw2(1);
        };
        i.onkeydown = (e) => {
          if (e.key == "Enter") ok(1);
          if (e.key == "Escape") ok(0);
        };
        i.onblur = () => ok(1);
        t.replaceWith(i);
        i.focus();
        i.select();
      });
      t.title = "Klicken zum Umbenennen";
      T2.append(t);
      if (ordner()) {
        const o = btn("pr ob", null, () => ord2(!oz()), "Ordner " + f.p.n);
        o.innerHTML = fo(ordWar);
        const W0 = wurzeln();
        o.title = W0.map((w) => w.p).join("\n") + "\nKlick zeigt die Dateien (Strg Umschalt E)";
        o.append(el("span", "", ordner()));
        if (W0.length > 1) o.append(el("b", "", "+" + (W0.length - 1)));
        T2.append(o);
        requestAnimationFrame(ordBtns2);
      } else {
        const o = btn("pr ob", null, () => ordDazu(o), "Ordner wählen");
        o.innerHTML = ic("foldplus");
        o.append(el("span", "", "Ordner wählen"));
        T2.append(o);
      }
    } else T2.append(el("span", "ttl", view == "neu" ? "Neuer Chat" : view == "mem" ? "Gedächtnis" : "Einstellungen"));
    T2.append(el("span", "sp"));
    const tb = (n2, ico, lb, cnt, aria) => {
      const x = btn("tb", null, () => open2(n2, 1), aria || n2);
      x.innerHTML = ico ? ic(ico) : "";
      if (lb) x.append(el("span", "lb", lb));
      if (cnt) x.append(cnt);
      x.setAttribute("aria-pressed", panel == n2);
      T2.append(x);
    };
    if (view == "chat" && cur == 1) {
      tb("Vorschau", "globe", "");
      tb("Änderungen", "", "", pm2(tot(1), tot(2), "kopf"), "Änderungen");
    }
    const n = running();
    if (n) {
      const nl = el("span", "jb");
      nl.append(el("i"), String(n));
      tb("Hintergrund", "", "", nl, "Hintergrund, " + n + (n > 1 ? " laufen" : " läuft"));
    }
  }, settings2 = function() {
    const s = el("div", "set");
    s.append(el("h2", "", "Einstellungen"), el("div", "dim", "Was man wirklich umstellt. Alles andere liegt gesammelt unter Erweitert."));
    for (const [g, o] of SET) {
      s.append(el("h3", "", g));
      for (const r of o) {
        const d2 = el("div", "opt"), t2 = el("div", "", r[0]);
        if (r[1]) t2.append(el("small", "", r[1]));
        const b = btn("sw2", null, () => {
          r[2] = !r[2];
          b.setAttribute("aria-checked", !!r[2]);
        }, r[0]);
        b.setAttribute("role", "switch");
        b.setAttribute("aria-checked", !!r[2]);
        d2.append(t2, b);
        s.append(d2);
      }
    }
    s.append(el("h3", "", "Erweitert"));
    const d = el("div", "opt"), t = el("div", "", "Server, Kontextgrenzen, MCP, Sprachserver, Datenordner");
    t.append(el("small", "", "Durchsuchbar, mit Knopf zum Zurücksetzen"));
    d.append(t, btn("bt", "Öffnen", no));
    s.append(d);
    return s;
  }, leiste2 = function() {
    const d = el("div", "leiste"), P0 = pro(), W = wurzeln(), kn = (html, t, f, titel) => {
      const b = btn("lo", null, () => f(b));
      b.innerHTML = html;
      if (t) b.append(el("span", "", t));
      b.title = titel;
      return b;
    }, oben2 = (b) => {
      const q = b.getBoundingClientRect();
      return [q.left, q.top - 6];
    };
    const p = kn(fo(0), P0.n, (b) => {
      const [x, y] = oben2(b);
      menu2(x, y, [{ h: "Wo soll Forge bauen?" }, ...proj.filter((q) => q.n != OP).map((q) => ["folder", q.n, "", () => {
        neuP = q.n;
        draw2();
      }, q == P0, q.o?.[0]?.p]), ["note", "Ohne Projekt", "", () => {
        neuP = OP;
        neuO = [];
        draw2();
      }, P0.n == OP], 0, ["foldplus", "Neues Projekt …", "", () => projDlg2()]], 1);
      b.querySelector(".fo").classList.add("auf");
    }, W[0]?.p || "Projekt wählen");
    p.classList.add("haupt");
    p.insertAdjacentHTML("beforeend", ic("down"));
    d.append(p);
    W.slice(P0.n == OP ? 0 : 1).forEach((w) => d.append(kn(ic(w.nur ? "lock" : "folder"), w.n, (b) => wmenu2(w, ...oben2(b), 1), w.p + (w.nur ? ", nur lesen" : ", darf ändern"))));
    const pl = kn(ic("foldplus"), W.length > 1 ? "" : W.length ? "Ordner hinzufügen" : "Ordner wählen", (b) => ordDazu(b, 1), "Ordner hinzufügen");
    pl.classList.add("plus2");
    pl.setAttribute("aria-label", "Ordner hinzufügen");
    d.append(pl);
    if (W[0]) d.append(el("span", "m lp", W[0].p));
    return d;
  }, fresh2 = function() {
    const n = el("div", "new");
    n.append(el("div", "zl", "Zuletzt"));
    for (const c of proj.flatMap((p) => p.c.map((c2) => ({ ...c2, p: p.n }))).slice(0, 4)) {
      const b = btn("last", null, () => {
        cur = c.id;
        view = "chat";
        draw2();
      });
      b.append(el("span", "", c.t), el("span", "", c.p));
      n.append(b);
    }
    return n;
  }, memWeg2 = function(m, danach) {
    const i = M.indexOf(m);
    if (i < 0) return;
    M.splice(i, 1);
    danach?.();
    toast2("Vergessen: " + m.t, "Rückgängig", () => {
      M.splice(i, 0, m);
      draw2(view != "mem" && cur != 1 && cur != 2);
    });
  }, memWo2 = function(b, m, neu) {
    const q = b.getBoundingClientRect();
    menu2(q.left, q.bottom + 4, [{ h: "Gilt für" }, ["globe", "Überall", "", () => {
      m.p = "";
      neu();
    }, !m.p], ...proj.filter((p) => p.n != OP).map((p) => ["folder", p.n, "", () => {
      m.p = p.n;
      neu();
    }, m.p == p.n])]);
  }, memKarte2 = function(m, neu) {
    const w = el("div", "mk");
    if (!m) {
      w.append(el("div", "dim", "Diesen Eintrag gibt es nicht mehr."));
      return w;
    }
    const mal = () => {
      w.textContent = "";
      w.append(el("p", "", m.x));
      const k2 = el("div", "mz");
      k2.append(el("span", "dim", m.a), ((b) => {
        b.innerHTML = ic(m.p ? "folder" : "globe");
        b.append(el("span", "", m.p ? "Nur in " + m.p : "Überall"));
        b.insertAdjacentHTML("beforeend", ic("down"));
        return b;
      })(btn("rolle", null, (e) => memWo2(e.currentTarget, m, () => {
        mal();
        neu?.();
      }), "Gilt für")));
      const c = m.c && chat(m.c);
      if (c && !(view == "chat" && cur == m.c)) {
        const b = btn("rolle", null, () => {
          cur = m.c;
          view = "chat";
          draw2();
        });
        b.innerHTML = ic("note");
        b.append(el("span", "", "Aus „" + c.c.t + "“"));
        k2.append(b);
      }
      k2.append(el("span", "dim", m.n ? `${m.n} Mal benutzt` : "Noch nie benutzt"));
      const a = el("div", "acts");
      a.append(btn("sbtn", "Bearbeiten", ed), btn("sbtn", "Vergessen", () => memWeg2(m, () => {
        const s = w.closest(".det")?.previousSibling;
        w.closest(".det")?.remove();
        s?.remove();
        neu?.();
      })));
      w.append(k2, a);
    };
    const ed = () => {
      w.textContent = "";
      const t = el("input", "ni2"), x = el("textarea", "ned"), a = el("div", "acts");
      t.id = "mt" + m.id;
      x.id = "mx" + m.id;
      t.value = m.t;
      t.setAttribute("aria-label", "Kurz gesagt");
      x.value = m.x;
      x.rows = 3;
      x.setAttribute("aria-label", "Genauer");
      const ok = () => {
        if (!t.value.trim()) return;
        m.t = t.value.trim();
        m.x = x.value.trim();
        const o = w.closest(".det")?.previousSibling?.querySelector(".o");
        if (o) o.textContent = m.t;
        mal();
        neu?.();
      };
      t.onkeydown = (e) => {
        if (e.key == "Enter") ok();
        if (e.key == "Escape") {
          e.stopPropagation();
          mal();
        }
      };
      a.append(btn("sbtn", "Speichern", ok), btn("sbtn", "Abbrechen", mal));
      w.append(t, x, a);
      t.focus();
    };
    mal();
    return w;
  }, mem2 = function() {
    const s = el("div", "set gm"), kopf = el("div", "gk"), T2 = el("div", "gt"), B = el("div");
    s.append(kopf, B);
    T2.setAttribute("role", "tablist");
    for (const n of ["Gemerkt", "Regeln", "Quellen"]) {
      const b = btn("t", n, () => {
        memTab = n;
        draw2();
      });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", n == memTab);
      T2.append(b);
    }
    kopf.append(T2);
    if (memTab == "Gemerkt") {
      const f = el("form", "gn"), i = el("input"), go = el("button", "bt", "Merken");
      i.id = "mneu";
      i.placeholder = "Etwas merken, zum Beispiel: Schreibe Kommentare auf Deutsch";
      i.setAttribute("aria-label", "Etwas merken");
      i.autocomplete = "off";
      f.append(i, go);
      f.onsubmit = (e) => {
        e.preventDefault();
        const t = i.value.trim();
        if (!t) return i.focus();
        const m = { id: ++memId, a: "Regel", p: "", n: 0, w: "gerade eben", neu: 1, t, x: "Von dir eingetragen." };
        M.unshift(m);
        memAuf = m.id;
        draw2();
      };
      const z = el("div", "gf"), q = el("label", "find"), qi = el("input"), L = el("div", "gl");
      q.innerHTML = ic("search");
      qi.id = "msuche";
      qi.placeholder = "Suchen";
      qi.setAttribute("aria-label", "Gedächtnis durchsuchen");
      qi.autocomplete = "off";
      qi.value = memQ;
      q.append(qi);
      const seg = el("div", "ga");
      for (const n of ["Alle", "Regeln", "Lösungen", "Fakten", "Nie benutzt"]) {
        const b = btn("", n, () => {
          memArt = n;
          [...seg.children].forEach((x) => x.setAttribute("aria-pressed", x == b));
          liste();
        });
        b.setAttribute("aria-pressed", n == memArt);
        seg.append(b);
      }
      z.append(q, seg);
      const liste = () => {
        L.textContent = "";
        const ql = memQ.trim().toLowerCase(), art = { Regeln: "Regel", Lösungen: "Lösung", Fakten: "Fakt" }[memArt], F3 = M.filter((m) => (!ql || (m.t + " " + m.x).toLowerCase().includes(ql)) && (!art || m.a == art) && (memArt != "Nie benutzt" || !m.n));
        if (!F3.length) L.append(el("div", "dim lee", M.length ? "Nichts gefunden." : "Noch nichts gemerkt. Forge trägt hier ein, was beim nächsten Mal hilft."));
        for (const g of ["", ...proj.map((p) => p.n)]) {
          const X = F3.filter((m) => m.p == g);
          if (!X.length) continue;
          const h = el("div", "gg");
          h.innerHTML = g ? fo(1) : ic("globe");
          h.append(el("span", "", g || "Überall"), el("span", "dim", String(X.length)));
          L.append(h);
          for (const m of X) {
            const b = el("button", "s");
            b.innerHTML = ic(ART[m.a]);
            b.append(el("span", "o tt", m.t), el("span"), el("span", "r", m.neu ? "neu" : m.n ? m.n + " Mal" : "nie"));
            const cv = el("span", "cv");
            cv.innerHTML = ic("down");
            b.append(cv);
            b.title = m.neu ? "Neu gemerkt" : m.n ? `Hat ${m.n} Mal benutzt` : "Noch nie benutzt";
            const auf = (v) => {
              b.setAttribute("aria-expanded", v);
              if (b.nextSibling?.classList?.contains("det")) b.nextSibling.remove();
              if (v) {
                const d = el("div", "det");
                d.append(memKarte2(m, () => {
                  memAuf = M.includes(m) ? m.id : null;
                  liste();
                }));
                b.after(d);
              }
            };
            b.onclick = (e) => {
              e.stopPropagation();
              const v = b.getAttribute("aria-expanded") != "true";
              memAuf = v ? m.id : null;
              auf(v);
            };
            b.oncontextmenu = (e) => {
              e.preventDefault();
              menu2(e.clientX, e.clientY, [["folder", "Gilt für …", "", () => memWo2(b, m, liste)], ["clip", "Kopieren", "", () => kopier(m.t + "\n" + m.x)], 0, ["trash", "Vergessen", "", () => memWeg2(m, liste)]]);
            };
            L.append(b);
            auf(memAuf == m.id);
          }
        }
        const DL = DAT_L.filter((d) => (memArt == "Alle" || memArt == "Fakten") && (!ql || (d[0] + " " + d[3].join(" ")).toLowerCase().includes(ql)));
        if (DL.length) {
          const h = el("div", "gg");
          h.innerHTML = ic("file");
          h.append(el("span", "", "Aus Dateien gelernt"), el("span", "dim", String(DL.reduce((a, d) => a + d[1], 0))));
          L.append(h);
          for (const d of DL) {
            const b = el("button", "s");
            b.innerHTML = ic("file");
            b.append(el("span", "o tt", d[0]), el("span"), el("span", "r", d[1] + " Einträge"));
            const cv = el("span", "cv");
            cv.innerHTML = ic("down");
            b.append(cv);
            b.setAttribute("aria-expanded", "false");
            b.onclick = (e) => {
              e.stopPropagation();
              if (b.nextSibling?.classList?.contains("det")) {
                b.nextSibling.remove();
                b.setAttribute("aria-expanded", "false");
                return;
              }
              const x = el("div", "det");
              for (const t of d[3]) x.append(el("p", "", t));
              x.append(el("div", "dim", `… ${d[1] - d[3].length} weitere, gelernt am ${d[2]}`));
              const a = el("div", "acts");
              a.append(btn("sbtn", "Alle zeigen", no), btn("sbtn", "Neu einlesen", () => toast2("Wird neu eingelesen, sobald das Modell Pause hat")), btn("sbtn", "Alle vergessen", () => {
                const i2 = DAT_L.indexOf(d);
                DAT_L.splice(i2, 1);
                liste();
                toast2(`${d[1]} Einträge vergessen`, "Rückgängig", () => {
                  DAT_L.splice(i2, 0, d);
                  draw2();
                });
              }));
              x.append(a);
              b.after(x);
              b.setAttribute("aria-expanded", "true");
            };
            L.append(b);
          }
        }
      };
      qi.oninput = () => {
        memQ = qi.value;
        liste();
      };
      B.append(f, z, L, el("div", "dim gh", "Forge sucht je Auftrag höchstens acht passende Einträge aus. Der Rest kostet nichts."));
      liste();
      setTimeout(() => {
        const a = L.querySelector("[aria-expanded=true]");
        a?.scrollIntoView({ block: "nearest" });
      });
    }
    if (memTab == "Regeln") for (const [h, d, t] of [["Überall", "Gilt in jedem Projekt", "- Antworte auf Deutsch, kurz.\n- Nie git push ausführen.\n- Kommentare im Code auf Deutsch."], ["wetter-app", "FORGE.md in C:\\Projekte\\wetter-app", "# wetter-app\n\nPrüfen mit npm test, Vorschau mit npm run dev.\n\n## Aufbau\n- src/zeit.ts zählt die Stunden\n- src/anzeige.ts zeichnet"]]) {
      const b = el("textarea", "gr");
      b.id = "gr-" + h;
      b.value = t;
      b.rows = t.split("\n").length + 1;
      b.setAttribute("aria-label", "Regeln: " + h);
      b.onchange = () => toast2("Gespeichert");
      const k2 = el("div", "gg");
      k2.innerHTML = h == "Überall" ? ic("globe") : fo(1);
      k2.append(el("span", "", h), el("span", "dim", d));
      B.append(k2, b);
    }
    if (memTab == "Regeln") B.append(el("div", "dim gh", "Regeln liest Forge bei jedem Auftrag. Kurz halten."));
    if (memTab == "Quellen") {
      const zeile = (i, t, d, r, x) => {
        const b = el("button", "s");
        b.innerHTML = ic(i);
        b.append(el("span", "o tt", t), el("span", "o m", d), el("span", "r", r));
        const cv = el("span", "cv");
        cv.innerHTML = ic("down");
        b.append(cv);
        b.setAttribute("aria-expanded", "false");
        b.onclick = (e) => {
          e.stopPropagation();
          const n = b.nextSibling;
          if (n?.classList?.contains("det")) {
            n.remove();
            b.setAttribute("aria-expanded", "false");
            return;
          }
          const q = el("div", "det");
          q.append(x());
          b.after(q);
          b.setAttribute("aria-expanded", "true");
        };
        return b;
      }, kopf2 = (i, t, d) => {
        const k2 = el("div", "gg");
        k2.innerHTML = ic(i);
        k2.append(el("span", "", t), el("span", "dim", d));
        return k2;
      };
      B.append(kopf2("book", "Zum Nachschlagen", "Forge sucht darin, wenn es etwas nicht weiß"));
      B.append(zeile("folder", "docs", "C:\\Projekte\\wetter-app\\docs", "214 Dateien", () => VIEW.kv({ list: [["Ordner", "C:\\Projekte\\wetter-app\\docs", 1], ["Stand", "heute, 13:50 Uhr"], ["Größe", "214 Dateien, 1.830 Abschnitte"]] })), zeile("folder", "spezifikation", "D:\\Dokumente\\spezifikation", "38 Dateien", () => VIEW.kv({ list: [["Ordner", "D:\\Dokumente\\spezifikation", 1], ["Stand", "gestern"], ["Größe", "38 Dateien, 412 Abschnitte"]] })));
      const p = btn("or plus1", null, () => {
        const q = p.getBoundingClientRect();
        ordWahl2(q.left, q.bottom + 6, 0, [], (l) => toast2(l.map((x) => x.n).join(", ") + " wird eingelesen"));
      });
      p.innerHTML = ic("foldplus");
      p.append(el("span", "nm", "Ordner hinzufügen"));
      B.append(p);
      B.append(kopf2("skill", "Skills", "Anleitungen, die Forge bei Bedarf lädt"));
      B.append(zeile("skill", "diagramme", "nur in wetter-app", "1.240 Token", () => VIEW.text({ x: ["Regeln für Diagramme in diesem Projekt: `src/diagramm/` benutzt reines SVG, keine Bibliothek."] })), zeile("skill", "release-notizen", "überall", "860 Token", () => VIEW.text({ x: ["Kurze Notizen für Benutzer, ein Satz je Änderung, das Wichtigste zuerst."] })));
    }
    return s;
  }, draw2 = function(keep) {
    side2();
    top2();
    const S = $("#scroll");
    if (!keep) {
      S.textContent = "";
      S.append(view == "chat" ? cur == 1 ? thread3() : own2() : view == "neu" ? fresh2() : view == "mem" ? mem2() : settings2());
      S.scrollTop = view == "chat" ? S.scrollHeight : 0;
    }
    $("#dock").hidden = view == "set" || view == "mem";
    stat2();
    dock2();
    if (panel) pan2();
  }, stat2 = function() {
    const L = live();
    $("#stat").style.visibility = view == "chat" && cur == 1 ? "" : "hidden";
    $("#app").classList.toggle("busy", L);
    $("#stAvg").textContent = "Ø " + avg + " Tok/s";
    $("#stTok").textContent = (L ? speed : 0) + " Tok/s";
    $("#stCache").textContent = "Cache " + hit() + " %";
    const c = C.reduce((s, x) => s + x[1], 0);
    $("#stCtx").textContent = "Kontext " + Math.round(c / MAX * 100) + " %";
    $("#stBar").style.width = c / MAX * 100 + "%";
    const g = $("#go");
    g.innerHTML = ic(L ? "stop" : "up");
    g.classList.toggle("stop", L);
    g.setAttribute("aria-label", L ? "Stoppen" : "Senden");
  }, dock2 = function() {
    const X = $("#extra");
    X.textContent = "";
    if (view == "neu") {
      X.append(leiste2());
      return;
    }
    if (view == "chat" && cur == 3 && !frage3 && !wurzeln().some((w) => w.n == "design-system")) {
      const a = el("div", "ask"), z = (t, sub, f) => {
        const b = btn("ao zwei", null, () => {
          f();
          draw2();
        });
        b.append(el("span", "", t), el("span", "dim", sub));
        a.append(b);
      };
      a.append(el("div", "aq", "Darf Forge in den Ordner „design-system“ schauen?"), el("div", "dim m pfad", ORT + "design-system"));
      z("Ja, nur lesen", "Kommt zum Projekt dazu", () => dazu2([{ n: "design-system", p: ORT + "design-system", nur: 1 }]));
      z("Ja, und dort auch ändern", "Kommt zum Projekt dazu", () => dazu2([{ n: "design-system", p: ORT + "design-system", nur: 0 }]));
      z("Nein", "Forge arbeitet ohne den Ordner weiter", () => {
        frage3 = "nein";
      });
      X.append(a);
      return;
    }
    if (view != "chat" || cur != 1) return;
    if (stage >= 0 && busy) {
      const b = btn("stg", null, () => {
        const S = $("#scroll"), low2 = S.scrollHeight - S.scrollTop - S.clientHeight < 200;
        stOpen = !stOpen;
        dock2();
        if (low2) S.scrollTop = 1e6;
      });
      b.setAttribute("aria-expanded", stOpen);
      b.append(el("b", "", `Etappe ${stage + 1} von ${STAGES.length}`), el("span", "", STAGES[stage]));
      const c = el("span", "ch");
      c.innerHTML = ic("down");
      if (stOpen) c.style.rotate = "180deg";
      b.append(c);
      X.append(b);
      if (stOpen) {
        const u = el("div", "stl");
        STAGES.forEach((t, i) => {
          const r = el("div", i == stage ? "on" : "");
          r.innerHTML = i < stage ? ic("check") : '<span class="nr">' + (i + 1) + "</span>";
          r.append(t);
          u.append(r);
        });
        const a = el("div", "acts");
        a.append(btn("sbtn", "Auftrag in den Hintergrund", toBg2));
        u.append(a);
        X.append(u);
      }
    }
    if (asking) {
      const a = el("div", "ask");
      a.append(el("div", "aq", asking.ask));
      for (const o of asking.o) a.append(btn("ao", o, () => asking.res(o)));
      a.append(el("div", "dim", "Oder schreib unten eine eigene Antwort."));
      X.append(a);
    }
  }, griff2 = function(o) {
    const g = el("div", o.hoch ? "grip h" : "grip" + (o.rechts ? "" : " l")), wo = (e) => o.hoch ? e.clientY : e.clientX, um = o.rechts || o.hoch;
    g.title = (o.hoch ? "Höhe" : "Breite") + " ziehen, Doppelklick setzt zurück";
    g.tabIndex = 0;
    g.setAttribute("role", "separator");
    g.setAttribute("aria-orientation", o.hoch ? "horizontal" : "vertical");
    g.setAttribute("aria-label", (o.hoch ? "Höhe: " : "Breite: ") + o.name);
    const k2 = (x) => Math.round(Math.max(o.min, Math.min(Math.max(o.min, o.max()), x)));
    g.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      const x0 = wo(e), w0 = o.ist();
      let roh = w0;
      o.los(1);
      g.classList.add("zieht");
      g.onpointermove = (v) => {
        roh = w0 + (um ? x0 - wo(v) : wo(v) - x0);
        o.setze(k2(roh));
        o.aus.classList.toggle("gleich", roh < o.zu);
      };
      g.onpointerup = g.onpointercancel = () => {
        g.onpointermove = g.onpointerup = g.onpointercancel = null;
        g.classList.remove("zieht");
        o.aus.classList.remove("gleich");
        o.los(0);
        if (roh < o.zu) o.schliess();
      };
    };
    g.ondblclick = () => o.norm();
    g.onkeydown = (e) => {
      const d = (o.hoch ? { ArrowUp: -24, ArrowDown: 24 } : { ArrowLeft: -16, ArrowRight: 16 })[e.key];
      if (d) {
        e.preventDefault();
        o.setze(k2(o.ist() + (um ? -d : d)));
      }
    };
    return g;
  }, open2 = function(t, toggle) {
    if (toggle && panel == t) panel = null;
    else panel = t;
    pan2();
    top2();
  }, doors2 = function() {
    const l = innerWidth > 820 ? !$("#app").classList.contains("slim") : $("#side").classList.contains("open");
    for (const [i, on, n] of [["#dl", l, "Chats"], ["#dr", !!panel, "Seitenfenster"]]) {
      const b = $(i), t = n + (on ? " einfahren" : " ausfahren");
      b.classList.toggle("auf", on);
      b.setAttribute("aria-expanded", on);
      b.setAttribute("aria-label", t);
      b.title = t + (i == "#dl" ? " (Strg B)" : " (Strg J)");
    }
    ordBtns2();
  }, pan2 = function() {
    const A = $("#pan");
    clearTimeout(slide);
    if (!panel) {
      A.classList.add("zu");
      slide = setTimeout(() => A.hidden = true, 230);
      doors2();
      return;
    }
    last = panel;
    const was = A.hidden || A.classList.contains("zu");
    const { w, over, br } = weit2();
    if (panel != "Datei") vor = panel;
    A.style.setProperty("--pw", w + "px");
    A.textContent = "";
    const Q = el("div", "pi");
    if (was) {
      A.hidden = false;
      A.classList.add("zu");
      A.offsetWidth;
      A.classList.remove("zu");
    }
    doors2();
    const g0 = griff2({ name: "Seitenfenster", ist: () => A.offsetWidth, min: ordOn && !over ? 540 : 320, max: () => innerWidth - (innerWidth > 1180 ? sb() + 320 : 120), zu: 220, los: (v) => A.style.transition = v ? "none" : "", setze: (x2) => {
      pw[br] = x2;
      A.style.setProperty("--pw", x2 + "px");
    }, norm: () => {
      delete pw[br];
      ord0();
    }, schliess: () => {
      delete pw[br];
      open2(panel, 1);
    }, aus: A, rechts: 1 });
    const t = el("div", "tabs"), ts = el("div", "ts");
    ts.setAttribute("role", "tablist");
    for (const n of TABS) {
      const b = btn("t", n, () => open2(n));
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", n == panel);
      ts.append(b);
    }
    const x = btn("ib", null, () => open2(panel, 1), "Seitenfenster schließen");
    x.innerHTML = ic("x");
    const ob = btn("ib ob2", null, () => ord2(!ordOn), "Ordner");
    ob.innerHTML = fo(ordWar);
    t.append(ts, ob, x);
    const B = el("div", "pb");
    Q.append(t, B, ordBau2(over));
    A.append(g0, Q);
    requestAnimationFrame(ordBtns2);
    if (panel == "Datei") dateiBau2(B);
    if (panel == "Vorschau") {
      B.className = "pv";
      const n = el("div", "url"), i = (k2, l2, f2) => {
        const q = btn("ib", null, f2, l2);
        q.innerHTML = ic(k2);
        q.title = l2;
        return q;
      };
      const f = el("div", "frame" + (phone ? " ph" : "")), host = el("div", "host"), nl = el("div", "nl"), sh = host.attachShadow({ mode: "open" }), H = hist();
      f.append(host, nl);
      if (at2 >= H.length || at2 < 0) at2 = H.length - 1;
      const go = () => {
        SITE.mods = H[at2].m;
        SITE(sh, H[at2].v ? day : 1, (d) => {
          day = d;
          setTimeout(pins2);
        }, H[at2].v);
        requestAnimationFrame(pins2);
      };
      const aim = i("aim", "Zeigen und ändern (Strg Umschalt C)", () => aimOn2(!aiming)), nb = i("note", "Alle Notizen", () => noteList2(nb));
      V = { f, nl, sh, aim, nb, last: () => at2 == H.length - 1 };
      aiming = false;
      n.append(i("again", "Neu laden", go), el("span", "m adr", "localhost:5173"), nb, aim, i("dots", "Mehr", (e) => {
        const q = e.currentTarget.getBoundingClientRect();
        menu2(q.right - 240, q.bottom + 4, [[phone ? "screen" : "phone", phone ? "Volle Breite" : "Handy-Breite", "", () => {
          phone = !phone;
          pan2();
        }], ["cam", "Screenshot in den Chat", "", () => {
          const s = step2({ s: ["cam", "Screenshot", "localhost:5173", ""], m: 1, img: [phone ? 3 + (day == 2 ? 1 : 0) : day] });
          extra.push(s);
          $("#c1")?.append(s);
          $("#scroll").scrollTop = 1e6;
        }], ["bg", "Im Browser öffnen", "", no]]);
      }));
      new ResizeObserver(() => V?.f == f && pins2()).observe(f);
      const t2 = el("div", "tl"), l = el("span", "tn"), g = el("input"), m = btn("sbtn", "Ab hier weiter", () => {
        toast2(`Stand „${H[at2].t}“ wiederhergestellt`, "Rückgängig", () => {
          at2 = 99;
          pan2();
        });
      });
      g.type = "range";
      g.min = 0;
      g.max = H.length - 1;
      g.value = at2;
      g.setAttribute("aria-label", "Verlauf der Seite");
      const show3 = () => {
        l.textContent = at2 == H.length - 1 ? "Jetzt" : H[at2].t;
        m.hidden = at2 == H.length - 1;
        go();
      };
      g.oninput = () => {
        at2 = +g.value;
        show3();
      };
      const tw = el("div", "tw");
      H.forEach((_, i2) => {
        const q = el("i");
        q.style.left = `calc(7px + (100% - 14px)*${i2 / (H.length - 1)})`;
        tw.append(q);
      });
      tw.append(g);
      t2.append(l, tw, m);
      B.append(n, f, t2);
      show3();
    }
    if (panel == "Analyse") {
      const re = R.filter((r) => r.x).length;
      B.append(el("h3", "", "Neu einlesen"), el("div", "big", `${hit()} % aus dem Cache, ${re == 1 ? "einmal" : re + " Mal"} unnötig neu gelesen`), el("div", "dim", "Jeder Balken ist eine Runde. Farbig heißt: Das Modell musste etwas noch einmal lesen."));
      const g = el("div", "rounds"), mx = Math.max(...R.map((r) => r.a)), W = el("div", "why");
      const why = () => {
        const r = R[sel];
        W.textContent = "";
        W.append(el("b", "", `Runde ${sel + 1}: `), r.x ? `${de(r.x)} Token erneut gelesen. ${r.why}` : `${de(r.n)} neue Token gelesen, ${de(r.c)} aus dem Cache. Nichts doppelt.`);
        [...g.children].forEach((b, i) => b.setAttribute("aria-pressed", i == sel));
      };
      R.forEach((r, i) => {
        const b = btn("", null, () => {
          sel = i;
          why();
        }, "Runde " + (i + 1));
        for (const [c, v] of [["x", r.x], ["n", r.n], ["c", r.c]]) if (v) {
          const q = el("i", c);
          q.style.height = v / mx * 100 + "%";
          b.append(q);
        }
        g.append(b);
      });
      B.append(g, W);
      why();
      const tt2 = T.reduce((s, x2) => s + x2[1], 0), ct = C.reduce((s, x2) => s + x2[1], 0);
      B.append(el("h3", "", "Zeit: 2 Min. 14 Sek."), bar(T, tt2), ...T.map((x2) => kv(x2[0], x2[1] + " Sek.", x2[2])), el("h3", "", `Kontext: ${Math.round(ct / MAX * 100)} % von 131 Tsd.`), bar(C, MAX), ...C.map((x2) => kv(x2[0], de(x2[1]), x2[2])), kv("Frei", de(MAX - ct)), el("h3", "", "Token in diesem Lauf"), kv("Aus dem Cache", de(sum((r) => r.c))), kv("Neu gelesen", de(sum((r) => r.n + r.x))), kv("Geschrieben", de(OUT)), kv("Durchschnitt", avg + " Tok/s"));
    }
    if (panel == "Änderungen") {
      const h = el("h3", "", D.length + " Dateien ");
      h.append(pm2(tot(1), tot(2)));
      B.append(h);
      const tb = bars2(tot(1), tot(2), tot(1) + tot(2));
      tb.classList.add("ges");
      B.append(tb);
      D.forEach((f, i) => {
        const d = el("div", "file"), b = btn("", null, () => {
          o = !o;
          r();
        });
        b.innerHTML = ic("down");
        b.append(el("span", "n", f[0]), pm2(f[1], f[2]));
        b.oncontextmenu = (e) => {
          e.preventDefault();
          fmenu2(f[0], e.clientX, e.clientY, 1);
        };
        let o = i == oFile;
        const r = () => {
          d.querySelector(".dif")?.remove();
          b.setAttribute("aria-expanded", o);
          b.firstChild.style.rotate = o ? "0deg" : "-90deg";
          if (o) d.append(diff2(i));
        };
        d.append(b);
        r();
        B.append(d);
      });
      const a = el("div", "acts");
      a.append(btn("bt", "Committen", no), btn("bt", "Alles zurücksetzen", no));
      B.append(a);
    }
    if (panel == "Hintergrund") {
      const f = el("form", "bgn"), i = el("input");
      i.id = "bgi";
      i.placeholder = "Auftrag direkt im Hintergrund starten";
      i.setAttribute("aria-label", i.placeholder);
      const s = el("button", "bt", "Starten");
      f.append(i, s);
      f.onsubmit = (e) => {
        e.preventDefault();
        if (i.value.trim()) bgStart(i.value.trim());
      };
      B.append(f);
      for (const [t2, on] of [["Läuft", 1], ["Fertig", 0]]) {
        const js = jobs.filter((j) => !!j.run == !!on);
        if (!js.length) continue;
        B.append(el("h3", "", t2));
        for (const j of js) {
          const q = el("div", "job" + (j.run ? " on" : ""));
          q.append(kv(j.n, j.t), el("div", "dim m", j.d));
          if (j.run) {
            const a = el("div", "acts");
            a.append(j.chat ? btn("bt", "Zurückholen", () => {
              jobs = jobs.filter((x2) => x2 != j);
              cur = 1;
              view = "chat";
              draw2();
              top2();
            }) : btn("bt", j.srv ? "Vorschau" : "Ausgabe", () => j.srv ? open2("Vorschau") : no()), btn("bt", "Stoppen", () => {
              j.run = 0;
              j.t = "gestoppt";
              if (j.chat) {
                runId++;
                busy = false;
              }
              pan2();
              top2();
              side2();
              stat2();
            }));
            q.append(a);
          }
          B.append(q);
        }
      }
    }
  }, job2 = function(j) {
    jobs.unshift(j);
    if (panel == "Hintergrund") pan2();
    top2();
    return j;
  }, jobDone2 = function(j, t) {
    if (!j.run) return;
    j.run = 0;
    j.t = t;
    if (panel == "Hintergrund") pan2();
    top2();
  }, dazu2 = function(L) {
    const h = halter();
    if (!h || !L.length) return;
    const alt = [...h.o || []], neu = L.filter((x) => !alt.some((w) => w.p.toLowerCase() == x.p.toLowerCase()));
    if (!neu.length) {
      toast2("Der Ordner ist schon dabei");
      return;
    }
    h.o = [...alt, ...neu.map((x, i) => ({ ...x, nur: alt.length + i == 0 ? 0 : x.nur ?? 1 }))];
    for (const x of neu) offen.add("W:" + x.n);
    const na = neu.map((x) => x.n).join(", ");
    if (view == "chat" && cur == 1) {
      const n = step2({ s: ["folder", neu.length > 1 ? "Ordner dabei" : "Ordner dabei", na, neu.some((x) => x.nur ?? 1) ? "nur lesen" : "darf ändern"], v: ["kv", { list: [...neu.map((x) => [x.n, x.p, 1]), ["Token", TOKTEXT], ["Rechte ändern", "Rechtsklick auf den Ordner im Seitenfenster"]] }] });
      extra.push(n);
      $("#c1")?.append(n);
      $("#scroll").scrollTop = 1e6;
    }
    draw2(view == "chat" && cur == 1);
    baumNeu2();
    toast2(`${na} ${neu.length > 1 ? "sind" : "ist"} dabei. Kostet keine Token.`, "Rückgängig", () => {
      h.o = alt;
      draw2(1);
      if (view != "chat" || cur != 1) draw2();
    });
  }, ordWahl2 = function(x, y, hoch2, da, ok) {
    close2();
    pop = el("div", "pop pick ow");
    const f = el("label", "find"), i = el("input"), L = el("div", "ol"), S = /* @__PURE__ */ new Map(), fuss = el("div", "of2"), go = btn("bt voll", "Hinzufügen", () => {
      const l = [...S.values()];
      close2();
      ok(l);
    });
    f.innerHTML = ic("search");
    i.id = "owsuche";
    i.placeholder = "Suchen oder Pfad einfügen";
    i.setAttribute("aria-label", i.placeholder);
    i.autocomplete = "off";
    f.append(i);
    const gibt = (p) => da.some((w) => w.p.toLowerCase() == p.toLowerCase()), stand = () => {
      go.disabled = !S.size;
      go.textContent = S.size > 1 ? `${S.size} hinzufügen` : "Hinzufügen";
    };
    const mal = () => {
      L.textContent = "";
      const q = i.value.trim(), ql = q.toLowerCase(), R2 = ZULETZT.filter(([n, p]) => (n + " " + p).toLowerCase().includes(ql)).map(([n, p]) => ({ n, p }));
      if (/^([a-z]:\\|\\\\|\/)/i.test(q) && !R2.some((r) => r.p.toLowerCase() == ql.replace(/\\$/, ""))) {
        const p = q.replace(/[\\/]+$/, "");
        R2.unshift({ n: p.split(/[\\/]/).at(-1) || p, p });
      }
      for (const v of S.values()) if (!R2.some((r) => r.p == v.p) && !q) R2.unshift(v);
      if (!q) L.append(el("div", "hd", "Zuletzt benutzt"));
      if (!R2.length) L.append(el("div", "dim lee", "Nichts gefunden. Du kannst auch einen Pfad einfügen."));
      for (const v of R2) {
        const d = gibt(v.p), b = btn("or oz" + (S.has(v.p) ? " an" : ""), null, () => {
          if (d) return;
          S.has(v.p) ? S.delete(v.p) : S.set(v.p, v);
          b.classList.toggle("an", S.has(v.p));
          b.setAttribute("aria-checked", S.has(v.p));
          b.querySelector(".fo").classList.toggle("auf", S.has(v.p));
          stand();
        });
        b.setAttribute("role", "checkbox");
        b.setAttribute("aria-checked", S.has(v.p) || d);
        b.disabled = d;
        b.innerHTML = '<span class="hk">' + ic("check") + "</span>" + fo(S.has(v.p) || d);
        const t = el("span", "nm");
        t.append(el("span", "", v.n), el("span", "sub m", v.p));
        b.append(t);
        if (d) b.append(el("span", "dim", "schon dabei"));
        L.append(b);
      }
    };
    i.oninput = mal;
    i.onkeydown = (e) => {
      if (e.key == "Enter") {
        e.preventDefault();
        if (S.size && !i.value.trim()) go.click();
        else {
          const b = L.querySelector(".oz:not(:disabled)");
          if (b) {
            b.click();
            i.value = "";
            mal();
          }
        }
      }
      if (e.key == "Escape") {
        e.stopPropagation();
        close2();
      }
    };
    fuss.append(btn("bt", "Durchsuchen …", () => toast2("Im echten Forge öffnet sich hier das Windows-Fenster zur Ordnerwahl")), go);
    pop.append(f, L, fuss);
    mal();
    stand();
    place2(x, y, hoch2);
    i.focus();
  }, wmenu2 = function(w, x, y, hoch2) {
    const h = halter(), k2 = h.o.indexOf(w);
    menu2(x, y, [{ h: w.p }, ...k2 ? [["", "Nur lesen", "", () => {
      w.nur = 1;
      baumNeu2();
      draw2(1);
    }, !!w.nur], ["", "Darf ändern", "", () => {
      w.nur = 0;
      baumNeu2();
      draw2(1);
    }, !w.nur], ["folder", "Zum Hauptordner machen", "", () => {
      h.o = [w, ...h.o.filter((q) => q != w)];
      w.nur = 0;
      baumNeu2();
      draw2(1);
      if (view == "neu") draw2();
    }], 0] : [], ["clip", "Pfad kopieren", "", () => kopier(w.p)], ["bg", "Im Explorer zeigen", "", no], ...k2 || pro().n == OP ? [0, ["x", "Aus dem Projekt nehmen", "", () => raus2(w)]] : []], hoch2);
  }, raus2 = function(w) {
    const h = halter(), alt = h.o;
    h.o = alt.filter((q) => q != w);
    baumNeu2();
    draw2(1);
    if (view == "neu") draw2();
    toast2(`${w.n} ist nicht mehr dabei. Der Ordner selbst bleibt, wie er ist.`, "Rückgängig", () => {
      h.o = alt;
      baumNeu2();
      draw2(1);
      if (view == "neu") draw2();
    });
  }, projDlg2 = function(P2, danach) {
    close2();
    $(".dlgw")?.remove();
    const W = el("div", "dlgw"), d = el("form", "dlg"), ko = el("div", "dk"), nf = el("label", "nf"), i = el("input"), box3 = el("div", "db"), fuss = el("div", "df"), ok = el("button", "bt voll", P2 ? "Fertig" : "Projekt anlegen"), alt = P2 && P2.o.map((w) => ({ ...w }));
    let L = P2 ? P2.o.map((w) => ({ ...w })) : [], selbst = !!P2, neuOrt = ORT;
    const off = () => {
      W.remove();
      removeEventListener("keydown", key, true);
    }, key = (e) => {
      if (e.key == "Escape" && !pop) {
        e.stopPropagation();
        off();
      }
    };
    W.setAttribute("role", "dialog");
    W.setAttribute("aria-modal", "true");
    W.setAttribute("aria-label", P2 ? "Projekt " + P2.n : "Neues Projekt");
    const x = btn("ib", null, off, "Schließen");
    x.type = "button";
    x.innerHTML = ic("x");
    ko.append(el("h3", "", P2 ? "Projekt " + P2.n : "Neues Projekt"), x);
    nf.innerHTML = fo(0);
    i.id = "pname";
    i.placeholder = "Zum Beispiel wetter-app";
    i.setAttribute("aria-label", "Name");
    i.autocomplete = "off";
    i.value = P2?.n || "";
    i.oninput = () => {
      selbst = !!i.value.trim();
      const n = L.find((w) => w.neu);
      if (n) {
        n.n = i.value.trim() || "neues-projekt";
        n.p = neuOrt + n.n;
      }
      mal();
    };
    nf.append(i);
    const rein = (l) => {
      for (const w of l) if (!L.some((q) => q.p.toLowerCase() == w.p.toLowerCase())) L.push({ ...w, nur: L.length ? w.nur ?? 1 : 0 });
      if (!selbst && L[0]) i.value = L[0].n;
      mal();
    };
    const knopf = (t, k2, f, c = "bt") => {
      const b = btn(c, null, () => f(b));
      b.type = "button";
      b.innerHTML = ic(k2);
      b.append(t);
      return b;
    };
    const mal = () => {
      box3.textContent = "";
      box3.classList.toggle("leer0", !L.length);
      nf.querySelector(".fo").classList.toggle("auf", !!L.length);
      const wahl = (b) => {
        const q = b.getBoundingClientRect();
        ordWahl2(q.left, q.bottom + 6, 0, L, rein);
      }, neu = () => {
        const n = i.value.trim() || "neues-projekt";
        L.unshift({ n, p: neuOrt + n, neu: 1, nur: 0 });
        L.slice(1).forEach((w) => w.nur ??= 1);
        mal();
        i.focus();
      };
      if (!L.length) {
        const a = el("div", "da");
        a.append(knopf("Ordner hinzufügen", "foldplus", wahl), knopf("Neuen Ordner anlegen", "plus", neu));
        box3.append(el("div", "dt", "Wo soll Forge bauen?"), a, el("div", "dim", "Oder Ordner aus dem Explorer hierher ziehen. Mehrere sind möglich."));
      } else {
        L.forEach((w, k2) => {
          const z = el("div", "dz");
          z.innerHTML = fo(1);
          const t = el("span", "nm");
          t.append(el("span", "", w.n));
          const pf = el("span", "sub m", w.p);
          t.append(pf);
          if (w.neu) pf.append(el("span", "neu1", " · neu"));
          const ro = btn("rolle", null, () => {
            const q2 = ro.getBoundingClientRect();
            menu2(q2.right - 230, q2.bottom + 4, [...k2 ? [["", "Nur lesen", "", () => {
              w.nur = 1;
              mal();
            }, !!w.nur, "Forge schaut hinein, ändert nichts"], ["", "Darf ändern", "", () => {
              w.nur = 0;
              mal();
            }, !w.nur, "Forge darf auch hier Dateien ändern"], ["folder", "Hier bauen", "", () => {
              L = [w, ...L.filter((q3) => q3 != w)];
              w.nur = 0;
              mal();
            }, 0, "Wird der Hauptordner"]] : w.neu ? [{ h: "Neuen Ordner anlegen in" }, ...[ORT, "D:\\", "C:\\Users\\Ich\\Desktop\\"].map((o) => ["", o, "", () => {
              neuOrt = o;
              w.p = o + w.n;
              mal();
            }, o == neuOrt])] : [{ h: "Hauptordner: hier baut Forge" }, ["clip", "Pfad kopieren", "", () => kopier(w.p)]]]);
          });
          ro.type = "button";
          ro.append(el("span", "", k2 ? w.nur ? "Nur lesen" : "Darf ändern" : "Hier wird gebaut"));
          ro.insertAdjacentHTML("beforeend", ic("down"));
          const q = btn("ib", null, () => {
            L = L.filter((v) => v != w);
            if (L[0]) L[0].nur = 0;
            mal();
          }, w.n + " entfernen");
          q.type = "button";
          q.innerHTML = ic("x");
          z.append(t, ro, q);
          box3.append(z);
        });
        const a = el("div", "da");
        a.append(knopf("Weiteren Ordner hinzufügen", "foldplus", wahl, "sbtn fp"));
        box3.append(a);
      }
      ok.disabled = !L.length || !i.value.trim();
    };
    box3.ondragover = (e) => {
      e.preventDefault();
      box3.classList.add("drop");
    };
    box3.ondragleave = () => box3.classList.remove("drop");
    box3.ondrop = (e) => {
      e.preventDefault();
      box3.classList.remove("drop");
      rein(gezogen(e));
    };
    const ab = btn("bt", "Abbrechen", off);
    ab.type = "button";
    fuss.append(el("span", "dim", "Zusätzliche Ordner kosten keine Token."), ab, ok);
    d.onsubmit = (e) => {
      e.preventDefault();
      if (ok.disabled) return;
      const n = i.value.trim();
      off();
      if (P2) {
        if (neuP == P2.n) neuP = n;
        P2.n = n;
        P2.o = L;
        draw2(view == "chat");
        baumNeu2();
        toast2("Ordner gespeichert", "Rückgängig", () => {
          P2.o = alt;
          draw2(view == "chat");
          baumNeu2();
        });
        return;
      }
      const q = { n, o: L.map(({ neu, ...w }) => w), c: [] };
      proj.unshift(q);
      if (danach) danach(q);
      else {
        neuP = n;
        view = "neu";
        draw2();
        $("#txt").focus();
      }
      toast2(`Projekt „${n}“ angelegt`);
    };
    const lb = (t) => el("div", "dl2", t);
    d.append(ko, lb("Name"), nf, lb("Ordner"), box3, fuss);
    W.append(d);
    W.onpointerdown = (e) => {
      if (e.target == W && !pop) off();
    };
    document.body.append(W);
    addEventListener("keydown", key, true);
    mal();
    i.focus();
  }, weit2 = function() {
    const br = panel == "Vorschau" || panel == "Datei" || ordOn, w0 = pw[br] || (br ? Math.round(Math.min(860, innerWidth * 0.46)) : 420);
    if (!ordOn) return { w: w0, br };
    const ok = innerWidth <= 820 ? innerWidth >= 640 : w0 >= 540 || (innerWidth <= 1180 || innerWidth - sb() - 652 >= 370);
    return { w: ok && w0 < 540 ? 652 : w0, over: !ok, br };
  }, ordBtns2 = function() {
    const v = oz();
    ordWar = v;
    for (const b of document.querySelectorAll(".top .ob,.ob2")) {
      b.setAttribute("aria-expanded", v);
      b.querySelector(".fo")?.classList.toggle("auf", v);
      if (b.matches(".ob2")) {
        const t = "Ordner " + (ordner() || "") + (v ? " zuklappen" : " aufklappen");
        b.setAttribute("aria-label", t);
        b.title = t + " (Strg Umschalt E)";
      }
    }
  }, ord2 = function(v) {
    ordOn = v;
    if (!panel) {
      open2(last == "Datei" && !datei ? "Vorschau" : last);
      return;
    }
    const { w, over } = weit2(), O = $("#pan .ord");
    if (v) O.classList.toggle("over", !!over);
    O.offsetWidth;
    $("#pan").style.setProperty("--pw", w + "px");
    O.classList.toggle("zu", !v);
    if (v) baumNeu2();
    ordBtns2();
  }, ordBau2 = function(over) {
    const O = el("div", "ord" + (over ? " over" : "") + (ordOn ? "" : " zu")), I = el("div", "oi"), f = el("label", "find"), i = el("input"), L = el("div", "ol");
    f.innerHTML = ic("search");
    i.id = "osuche";
    i.placeholder = "Datei suchen";
    i.setAttribute("aria-label", i.placeholder);
    i.autocomplete = "off";
    i.value = oq;
    i.oninput = () => {
      oq = i.value;
      baumNeu2();
    };
    i.onkeydown = (e) => {
      if (e.key == "Escape" && oq) {
        e.stopPropagation();
        oq = i.value = "";
        baumNeu2();
      }
      if (e.key == "Enter") L.querySelector(".or[data-f]")?.click();
    };
    f.append(i);
    const pl = btn("or plus1", null, () => ordDazu(pl, 1));
    pl.innerHTML = ic("foldplus");
    pl.append(el("span", "nm", "Ordner hinzufügen"));
    I.append(f, L, pl);
    O.append(I);
    baum2(L, oq);
    L.onscroll = () => oY = L.scrollTop;
    requestAnimationFrame(() => L.scrollTop = oY);
    return O;
  }, baumNeu2 = function() {
    const L = $("#pan .ord .ol");
    if (!L) return;
    const y = L.scrollTop;
    baum2(L, oq);
    L.scrollTop = y;
  }, baum2 = function(L, q, nimm) {
    L.textContent = "";
    const W = wurzeln(), viele = W.length > 1;
    q = q.trim().toLowerCase();
    if (!W.length) {
      L.append(el("div", "dim lee", "Dieser Chat hat noch keinen Ordner."));
      return;
    }
    let treffer = 0;
    W.forEach((w, wi) => {
      const vor2 = wi ? w.n + "//" : "", F3 = Object.keys(DAT[w.n] || {}).filter((f) => f.toLowerCase().includes(q));
      if (q && !F3.length) return;
      treffer += F3.length;
      const root = { d: /* @__PURE__ */ new Map(), f: [] };
      for (const f of F3) {
        const a = f.split("/");
        let n = root;
        for (const x of a.slice(0, -1)) {
          if (!n.d.has(x)) n.d.set(x, { d: /* @__PURE__ */ new Map(), f: [] });
          n = n.d.get(x);
        }
        n.f.push(f);
      }
      const klapp = (b, g, w2) => () => {
        const v = !g.classList.contains("auf");
        v ? offen.add(w2) : offen.delete(w2);
        g.classList.toggle("auf", v);
        b.querySelector(".fo").classList.toggle("auf", v);
        b.setAttribute("aria-expanded", v);
        liveMark2();
      };
      const ebene = (n, at3, p) => {
        for (const [x, k2] of n.d) {
          const o = vor2 + p + x, a = !!q || offen.has(o), g = el("div", "fold of" + (a ? " auf" : "")), gi = el("div"), b = btn("or", null, (e) => kl(e));
          const kl = klapp(b, g, o);
          b.innerHTML = fo(a);
          b.dataset.o = o;
          b.setAttribute("aria-expanded", a);
          b.append(el("span", "nm", x));
          if (F3.some((f) => f.startsWith(p + x + "/") && geaendert(vor2 + f))) b.append(el("i", "gp"));
          b.oncontextmenu = (e) => {
            e.preventDefault();
            fmenu2(o, e.clientX, e.clientY, 2);
          };
          g.append(gi);
          at3.append(b, g);
          ebene(k2, gi, p + x + "/");
        }
        for (const f0 of n.f) {
          const f = vor2 + f0, c = geaendert(f), b = btn("or" + (c ? " ge" : "") + (panel == "Datei" && datei == f && !nimm || wink == f ? " on" : ""), null, () => nimm ? nimm(f) : zeig2(f)), nm = el("span", "nm"), t = f0.split("/").at(-1), i = q ? t.toLowerCase().indexOf(q) : -1;
          b.innerHTML = ic("file");
          b.dataset.f = f;
          b.title = vollPfad(f);
          if (i < 0) nm.textContent = t;
          else nm.append(t.slice(0, i), el("mark", "", t.slice(i, i + q.length)), t.slice(i + q.length));
          b.append(nm);
          if (c) b.append(pm2(c[1], c[2], "o" + cur + f));
          b.draggable = true;
          b.ondragstart = (e) => {
            e.dataTransfer.setData("text/forge-datei", f);
            e.dataTransfer.setData("text/plain", "@" + zeigN(f) + " ");
          };
          b.oncontextmenu = (e) => {
            e.preventDefault();
            if (!nimm) fmenu2(f, e.clientX, e.clientY);
          };
          at3.append(b);
        }
      };
      let ziel = L;
      if (viele) {
        const o = "W:" + w.n, a = !!q || (wi ? offen.has(o) : !offen.has("Z:" + w.n)), g = el("div", "fold of" + (a ? " auf" : "")), gi = el("div"), b = btn("or wz", null, () => {
          const v = !g.classList.contains("auf");
          if (wi) v ? offen.add(o) : offen.delete(o);
          else v ? offen.delete("Z:" + w.n) : offen.add("Z:" + w.n);
          g.classList.toggle("auf", v);
          b.querySelector(".fo").classList.toggle("auf", v);
          b.setAttribute("aria-expanded", v);
          liveMark2();
        });
        b.innerHTML = fo(a);
        b.setAttribute("aria-expanded", a);
        b.title = w.p + (wi ? w.nur ? " · nur lesen" : " · darf ändern" : " · hier wird gebaut");
        b.append(el("span", "nm", w.n));
        if (wi && w.nur) {
          const z = el("span", "schl");
          z.innerHTML = ic("lock");
          z.title = "Nur lesen";
          b.append(z);
        }
        b.oncontextmenu = (e) => {
          e.preventDefault();
          if (!nimm) wmenu2(w, e.clientX, e.clientY);
        };
        g.append(gi);
        L.append(b, g);
        ziel = gi;
      }
      if (!F3.length) ziel.append(el("div", "dim lee", "Der Ordner ist leer."));
      ebene(root, ziel, "");
    });
    if (q && !treffer) L.append(el("div", "dim lee", "Keine Datei gefunden."));
    liveMark2();
  }, liveMark2 = function() {
    for (const b of document.querySelectorAll(".or")) b.classList.toggle("lv", !!liveF && (b.dataset.f == liveF || !!b.dataset.o && liveF.startsWith(b.dataset.o + "/") && b.getAttribute("aria-expanded") == "false"));
  }, zeig2 = function(f) {
    datei = f;
    wink = null;
    const y = oY;
    open2("Datei");
    oY = y;
    requestAnimationFrame(() => [...document.querySelectorAll("#pan .or")].find((b) => b.dataset.f == f)?.focus({ preventScroll: true }));
  }, finden2 = function(f) {
    const v = f.includes("//") ? f.split("//")[0] + "//" : "", a = f.split("//").at(-1).split("/");
    if (v) offen.add("W:" + v.slice(0, -2));
    else offen.delete("Z:" + wurzeln()[0]?.n);
    for (let i = 1; i < a.length; i++) offen.add(v + a.slice(0, i).join("/"));
    oq = "";
    wink = f;
    const s = $("#osuche");
    if (s) s.value = "";
    ord2(true);
    baumNeu2();
    setTimeout(() => {
      [...document.querySelectorAll("#pan .or")].find((b) => b.dataset.f == f)?.scrollIntoView({ block: "center" });
    }, 240);
    setTimeout(() => {
      if (wink == f) {
        wink = null;
        baumNeu2();
      }
    }, 2600);
  }, einf2 = function(f, statt) {
    const x = $("#txt");
    let v = x.value;
    if (statt) v = v.replace(/@$/, "");
    x.value = v + (v && !/\s$/.test(v) ? " " : "") + "@" + zeigN(f) + " ";
    x.focus();
    x.oninput({ target: x });
  }, fmenu2 = function(f, x, y, wo) {
    menu2(x, y, [...wo == 2 ? [] : [["file", "Öffnen", "", () => zeig2(f)]], ...wo == 1 ? [["folder", "Im Ordner zeigen", "", () => finden2(f)]] : [], ["note", "In die Nachricht einfügen", "@", () => einf2(f)], ["clip", "Pfad kopieren", "", () => kopier(vollPfad(f))], 0, ["bg", "Im Explorer zeigen", "", no], ...wo == 2 ? [] : [["pen", "Im Editor öffnen", "", no]]]);
  }, pick2 = function(statt) {
    close2();
    const r = $("#plus").getBoundingClientRect();
    pop = el("div", "pop pick");
    const f = el("label", "find"), i = el("input"), L = el("div", "ol"), go = (p) => {
      close2();
      einf2(p, statt);
    };
    f.innerHTML = ic("search");
    i.id = "psuche";
    i.placeholder = "Datei suchen";
    i.setAttribute("aria-label", i.placeholder);
    i.autocomplete = "off";
    f.append(i);
    i.oninput = () => baum2(L, i.value, go);
    i.onkeydown = (e) => {
      if (e.key == "Enter") {
        e.preventDefault();
        L.querySelector(".or[data-f]")?.click();
      }
      if (e.key == "Escape") {
        e.stopPropagation();
        close2();
        $("#txt").focus();
      }
    };
    pop.append(f, L);
    baum2(L, "", go);
    place2(r.left, r.top - 8, 1);
    i.focus();
  }, dateiBau2 = function(B) {
    const f = datei, z = datVon(f), c = geaendert(f);
    B.className = "pv";
    const h = el("div", "url dh"), i = (k2, l, fn) => {
      const q = btn("ib", null, fn, l);
      q.innerHTML = ic(k2);
      q.title = l;
      return q;
    }, P2 = el("span", "m pf"), a = zeigN(f).split("/");
    P2.title = vollPfad(f);
    if (a.length > 1) P2.append(el("span", "dim", a.slice(0, -1).join("/") + "/"));
    P2.append(a.at(-1));
    h.append(P2);
    if (c) h.append(btn("tb", null, () => {
      oFile = Math.max(0, D.findIndex((x) => x[0] == f));
      open2("Änderungen");
    }, "Änderungen in dieser Datei zeigen"));
    if (c) h.lastChild.append(pm2(c[1], c[2]));
    h.append(i("dots", "Mehr", (e) => {
      const q = e.currentTarget.getBoundingClientRect();
      fmenu2(f, q.right - 230, q.bottom + 4, oz() ? 0 : 1);
    }), i("x", "Datei schließen", () => open2(vor)));
    const W = el("div", "dv"), d = el("div", "dif");
    W.append(d);
    B.append(h, W);
    if (!z) {
      d.append(el("div", "g", "Diese Datei gibt es hier nicht mehr."));
      return;
    }
    const alt = z.l.map((t) => t[0] == "+" ? ["a", t.slice(1)] : ["", t]), mehr = [];
    if (c && cur == 1) {
      if (f == "test/zeit.test.ts" && c[1] > 22) mehr.push(...NEXT.find((o) => o.plus).diff.filter((x) => x[0] == "a").map((x) => ["a", x[1].slice(1)]));
      else if (/anzeige\.css|seite\.ts/.test(f)) mehr.push(...c.slice(3).filter((x) => x[0] == "a").map((x) => ["a", x[1].slice(1)]));
    }
    const zeilen = [...alt, ...mehr], n = Math.max(zeilen.length, z.n + (f == "test/zeit.test.ts" && c ? c[1] - 22 : 0));
    const row = (nr, t, k2) => {
      const e = el("div", k2);
      e.append(el("span", "ln", nr), t || " ");
      d.append(e);
    };
    if (z.ab > 1) row("", `… ${z.ab - 1} Zeilen davor`, "g");
    zeilen.forEach(([k2, t], j) => row(z.ab + j, t, k2));
    const rest = n - (z.ab - 1) - zeilen.length;
    if (rest > 0) row("", `… ${rest} weitere Zeilen`, "g");
  }, aimOn2 = function(v) {
    aiming = v;
    if (!V) return;
    V.aim.setAttribute("aria-pressed", v);
    V.f.classList.toggle("aim", v);
    V.nl.querySelectorAll(".nb,.hl,.av").forEach((x) => x.remove());
    if (!v) return;
    if (!V.last()) {
      at2 = 99;
      pan2();
      return aimOn2(true);
    }
    toastOff();
    aimLayer2();
  }, rel2 = function(b) {
    const f = V.f.getBoundingClientRect();
    return { x: b.left - f.left + V.f.scrollLeft - V.f.clientLeft, y: b.top - f.top + V.f.scrollTop - V.f.clientTop, w: b.width, h: b.height };
  }, hitAt2 = function(x, y) {
    V.av.style.pointerEvents = "none";
    const e = V.sh.elementFromPoint(x, y);
    V.av.style.pointerEvents = "";
    if (!e) return null;
    for (const [q, n] of SELS) {
      const t = e.closest?.(q);
      if (t) return { t, q, n };
    }
    return null;
  }, target2 = function({ t, q, n }) {
    let sel2 = q;
    if (q == "nav button") sel2 = `nav button:nth-of-type(${[...t.parentNode.querySelectorAll("button")].indexOf(t) + 1})`;
    if (q == ".h>div") {
      sel2 = `.h>div:nth-child(${[...t.parentNode.children].indexOf(t) + 1})`;
      n += " " + t.lastChild.textContent;
    }
    return { sel: sel2, n, r: rel2(t.getBoundingClientRect()) };
  }, hl2 = function(r, n) {
    let h = V.nl.querySelector(".hl");
    if (!h) {
      h = el("div", "hl");
      h.append(el("span"));
      V.nl.append(h);
    }
    h.style.cssText = `left:${r.x - 5}px;top:${r.y - 5}px;width:${r.w + 10}px;height:${r.h + 10}px`;
    h.firstChild.textContent = n;
    h.classList.toggle("low", r.y < 34);
  }, aimLayer2 = function() {
    const v = V.av = el("div", "av");
    v.style.height = V.f.scrollHeight + "px";
    V.nl.append(v);
    let d = null, cur2 = null;
    v.onpointermove = (e) => {
      if (d) {
        const q = rel2({ left: Math.min(d.x, e.clientX), top: Math.min(d.y, e.clientY), width: Math.abs(e.clientX - d.x), height: Math.abs(e.clientY - d.y) });
        if (q.w > 8 || q.h > 8) {
          d.r = q;
          hl2({ x: q.x + 5, y: q.y + 5, w: q.w - 10, h: q.h - 10 }, "Bereich");
        }
        return;
      }
      const h = hitAt2(e.clientX, e.clientY);
      cur2 = h && target2(h);
      if (cur2) hl2(cur2.r, cur2.n);
      else V.nl.querySelector(".hl")?.remove();
    };
    v.onpointerdown = (e) => {
      e.preventDefault();
      v.setPointerCapture(e.pointerId);
      if (!cur2) {
        const h = hitAt2(e.clientX, e.clientY);
        cur2 = h && target2(h);
        if (cur2) hl2(cur2.r, cur2.n);
      }
      d = { x: e.clientX, y: e.clientY };
    };
    v.onpointerup = () => {
      const q = d?.r;
      d = null;
      if (q) noteBox2(bereich2(q));
      else if (cur2) noteBox2(cur2);
    };
  }, bereich2 = function(q) {
    let best = null, a = 0;
    for (const [sel2, n] of SELS) if (sel2 != ".h>div") for (const t of V.sh.querySelectorAll(sel2)) {
      const b = rel2(t.getBoundingClientRect()), w = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x), h = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y);
      if (w > 0 && h > 0 && w * h > a) {
        a = w * h;
        best = target2({ t, q: sel2, n });
      }
    }
    return { sel: best?.sel, n: best ? "Bereich um " + best.n : "Bereich", r: q };
  }, griffe2 = function(t, neu, ende) {
    const h = V.nl.querySelector(".hl");
    if (!h) return;
    h.classList.add("fest");
    h.querySelectorAll("i").forEach((x) => x.remove());
    const zieh = (e, k2) => {
      e.preventDefault();
      e.stopPropagation();
      const g = e.currentTarget;
      h.classList.remove("leise");
      if (pop) close2();
      g.setPointerCapture(e.pointerId);
      const a = { ...t.r }, x0 = e.clientX, y0 = e.clientY, W = V.f.clientWidth - 12, H = V.f.scrollHeight - 12;
      g.onpointermove = (v) => {
        const dx = v.clientX - x0, dy = v.clientY - y0;
        let l = a.x, o = a.y, re = a.x + a.w, u = a.y + a.h;
        if (k2 == "m") {
          const mx = Math.max(12 - l, Math.min(W - re, dx)), my = Math.max(12 - o, Math.min(H - u, dy));
          l += mx;
          re += mx;
          o += my;
          u += my;
        } else {
          if (k2.includes("w")) l = Math.max(12, Math.min(re - 14, l + dx));
          if (k2.includes("e")) re = Math.min(W, Math.max(l + 14, re + dx));
          if (k2.includes("n")) o = Math.max(12, Math.min(u - 14, o + dy));
          if (k2.includes("s")) u = Math.min(H, Math.max(o + 14, u + dy));
        }
        Object.assign(t, bereich2({ x: l, y: o, w: re - l, h: u - o }));
        hl2(t.r, t.n);
        neu();
      };
      g.onpointerup = g.onpointercancel = () => {
        g.onpointermove = g.onpointerup = g.onpointercancel = null;
        ende();
      };
    };
    for (const k2 of ["m", "n", "e", "s", "w", "nw", "ne", "sw", "se"]) {
      const g = el("i", "gr-" + k2);
      g.onpointerdown = (e) => zieh(e, k2);
      h.append(g);
    }
  }, noteBox2 = function(t, alt) {
    V.nl.querySelector(".av")?.remove();
    V.f.classList.remove("aim");
    const b = el("form", "nb"), ta = el("textarea"), row = el("div", "nr"), im = el("div", "ni"), W = Math.min(300, V.f.clientWidth - 24);
    let img = null;
    b.style.width = W + "px";
    ta.rows = 2;
    ta.placeholder = alt ? "Was stimmt hier noch nicht? Kann leer bleiben" : "Was soll sich hier ändern?";
    ta.setAttribute("aria-label", ta.placeholder);
    const file = el("input");
    file.type = "file";
    file.accept = "image/*";
    file.hidden = true;
    const take2 = (x) => {
      if (!x || !x.type.startsWith("image/")) return;
      const q = new FileReader();
      q.onload = () => {
        img = q.result;
        im.textContent = "";
        const m = el("img");
        m.src = img;
        m.alt = "Angehängtes Bild";
        im.append(m, btn("", "Entfernen", () => {
          img = null;
          im.textContent = "";
        }));
      };
      q.readAsDataURL(x);
    };
    file.onchange = () => take2(file.files[0]);
    ta.onpaste = (e) => {
      const x = [...e.clipboardData.files][0];
      if (x) {
        e.preventDefault();
        take2(x);
      }
    };
    const plus = btn("ib", null, () => file.click(), "Bild anhängen");
    plus.type = "button";
    plus.innerHTML = ic("plus");
    const l = el("label", "nc"), c = el("input");
    c.type = "checkbox";
    c.checked = !openN().some((n) => n.st == "offen");
    c.id = "nsend";
    l.append(c, "Gleich an Forge");
    const go = el("button", "go");
    go.innerHTML = ic("up");
    go.setAttribute("aria-label", alt ? "Markierung speichern" : "Notiz senden");
    if (alt) l.textContent = "Notiz " + alt.id;
    row.append(plus, l, el("span", "sp"), go);
    const nt = el("div", "nt", t.n);
    b.append(nt, im, ta, row, file);
    V.nl.append(b);
    const lage = () => {
      const y = t.r.y + t.r.h + 14, H = b.offsetHeight, vis = V.f.scrollTop + V.f.clientHeight;
      b.style.left = Math.max(12, Math.min(t.r.x, V.f.clientWidth - W - 12)) + "px";
      b.style.top = (y + H + 10 < vis ? y : t.r.y - H - 14 > V.f.scrollTop ? t.r.y - H - 14 : Math.max(V.f.scrollTop + 10, vis - H - 12)) + "px";
    };
    lage();
    griffe2(t, () => nt.textContent = t.n, () => {
      lage();
      ta.focus({ preventScroll: true });
    });
    ta.focus({ preventScroll: true });
    ta.oninput = () => {
      ta.style.height = "auto";
      ta.style.height = Math.min(130, ta.scrollHeight) + "px";
    };
    ta.onkeydown = (e) => {
      if (e.key == "Enter" && !e.shiftKey) {
        e.preventDefault();
        b.requestSubmit();
      }
      if (e.key == "Escape") {
        e.stopPropagation();
        aimOn2(false);
        pins2();
      }
    };
    b.onsubmit = (e) => {
      e.preventDefault();
      const x = ta.value.trim();
      if (alt) {
        const war = { sel: alt.sel, n: alt.n, r: alt.r };
        Object.assign(alt, { sel: t.sel, n: t.n, r: t.r });
        aimOn2(false);
        if (x || img) {
          alt.last = x || "Wie auf dem Bild";
          if (img) alt.img = img;
          alt.re.push({ me: 1, t: alt.last });
          alt.st = "wartet";
          pins2();
          nextNote2();
        } else {
          pins2();
          toast2("Markierung verschoben", "Rückgängig", () => {
            Object.assign(alt, war);
            pins2();
          });
        }
        return;
      }
      if (!x && !img) return ta.focus();
      const o = { id: ++nid, sel: t.sel, n: t.n, r: t.r, text: x || "Wie auf dem Bild", img, st: c.checked ? "wartet" : "offen", re: [] };
      notes.push(o);
      aimOn2(false);
      pins2();
      if (c.checked) nextNote2();
      else toast2(`${notes.filter((n) => n.st == "offen").length} gemerkt, noch nicht gesendet`, "An Forge senden", sendAll2);
    };
  }, pins2 = function() {
    if (!V?.f.isConnected) return;
    V.nl.querySelectorAll(".pin").forEach((x) => x.remove());
    const N = openN();
    V.nb.hidden = !notes.length;
    V.nb.querySelector(".cnt")?.remove();
    if (N.length) V.nb.append(el("span", "cnt", String(N.length)));
    if (!V.last()) return;
    for (const n of N) {
      const e = n.sel && V.sh.querySelector(n.sel), q = e && !n.n.startsWith("Bereich") ? rel2(e.getBoundingClientRect()) : n.r;
      if (!q.w) continue;
      const p = btn("pin " + n.st, null, () => thread22(n, p), `Notiz ${n.id}: ${n.text}`);
      if (n.st == "fertig") p.innerHTML = ic("check");
      else p.textContent = n.id;
      const wide = e && getComputedStyle(e).display == "block" && !n.n.startsWith("Bereich") ? Math.min(q.w, textW2(e)) : q.w;
      p.style.left = Math.min(V.f.clientWidth - 32, q.x + wide + 4) + "px";
      p.style.top = Math.max(4, q.y - 16) + "px";
      V.nl.append(p);
    }
  }, textW2 = function(e) {
    const g = document.createRange();
    g.selectNodeContents(e);
    return g.getBoundingClientRect().width;
  }, weg2 = function(n) {
    close2();
    const k2 = notes.indexOf(n);
    notes.splice(k2, 1);
    pins2();
    toast2("Notiz gelöscht", "Rückgängig", () => {
      notes.splice(k2, 0, n);
      pins2();
    });
  }, erledigt2 = function(n) {
    close2();
    const was = n.st;
    n.st = "zu";
    pins2();
    toast2("Notiz erledigt", "Rückgängig", () => {
      n.st = was;
      pins2();
    });
  }, thread22 = function(n, at3, edit) {
    close2();
    const t = marke(n), fest = n.st == "arbeitet";
    V.nl.querySelector(".hl")?.remove();
    hl2(t.r, t.n);
    V.nl.querySelector(".hl").classList.add("leise");
    if (!fest) griffe2(t, () => {
    }, () => noteBox2(t, n));
    pop = el("div", "pop info nth");
    const h = el("div", "nk"), ib = (k2, l, f) => {
      const b = btn("ib", null, f, l);
      b.innerHTML = ic(k2);
      b.title = l;
      return b;
    };
    h.append(el("b", "", n.n), el("span", "dim", "Notiz " + n.id), el("span", "sp"));
    if (!fest) h.append(ib("check", "Erledigt", () => erledigt2(n)), ib("dots", "Mehr", (e) => {
      const q2 = e.currentTarget.getBoundingClientRect();
      menu2(q2.right - 220, q2.bottom + 4, [["pen", "Bearbeiten", "", () => thread22(n, pinVon(n), 1)], ["pin", "Markierung verschieben", "", () => {
        const m2 = marke(n);
        hl2(m2.r, m2.n);
        griffe2(m2, () => {
          const x = V.nl.querySelector(".nb .nt");
          if (x) x.textContent = m2.n;
        }, () => {
        });
        noteBox2(m2, n);
      }], 0, ["trash", "Löschen", "", () => weg2(n)]]);
    }));
    h.append(ib("x", "Schließen", () => close2()));
    pop.append(h);
    if (edit) {
      const x = el("textarea", "ned");
      x.id = "nedit";
      x.rows = 2;
      x.value = n.text;
      x.setAttribute("aria-label", "Notiz bearbeiten");
      const sp = () => {
        const v = x.value.trim();
        if (!v) return;
        const neu = v != n.text;
        n.text = v;
        close2();
        if (neu && n.st != "offen") {
          n.last = v;
          n.st = "wartet";
          pins2();
          nextNote2();
        } else pins2();
      };
      x.onkeydown = (e) => {
        if (e.key == "Enter" && !e.shiftKey) {
          e.preventDefault();
          sp();
        }
        if (e.key == "Escape") {
          e.stopPropagation();
          thread22(n, at3);
        }
      };
      const a = el("div", "acts");
      a.append(btn("sbtn", n.st == "offen" ? "Speichern" : "Speichern und neu senden", sp), btn("sbtn", "Abbrechen", () => thread22(n, at3)));
      pop.append(x, a);
    } else {
      pop.append(el("div", "", n.text));
      if (n.img) {
        const m2 = el("img", "nimg");
        m2.src = n.img;
        m2.alt = "";
        pop.append(m2);
      }
      for (const x of n.re) pop.append(el("div", x.me ? "" : "dim2", x.t));
      pop.append(el("div", "dim", ST[n.st]));
      const a = el("div", "acts");
      if (n.st == "offen") a.append(btn("sbtn", "An Forge senden", () => {
        close2();
        n.st = "wartet";
        pins2();
        nextNote2();
      }));
      if (n.st == "fertig") {
        const i = el("input", "ni2");
        i.id = "nre";
        i.placeholder = "Noch nicht ganz? Schreib, was fehlt";
        i.setAttribute("aria-label", i.placeholder);
        i.onkeydown = (e) => {
          if (e.key == "Enter" && i.value.trim()) {
            n.last = i.value.trim();
            n.re.push({ me: 1, t: n.last });
            n.st = "wartet";
            close2();
            pins2();
            nextNote2();
          }
        };
        pop.append(i);
        a.append(btn("sbtn", "Passt so", () => erledigt2(n)), el("span", "dim", " oder die Markierung an den Ecken verschieben"));
      }
      if (a.children.length) pop.append(a);
    }
    const q = (at3?.isConnected ? at3 : pinVon(n) || V.f).getBoundingClientRect();
    place2(q.left - 140, q.bottom + 12);
    const m = V.nl.querySelector(".hl.leise")?.getBoundingClientRect(), u = pop.getBoundingClientRect();
    if (m && u.top < m.bottom + 8 && u.bottom > m.top - 8 && u.left < m.right + 8 && u.right > m.left - 8) {
      if (m.bottom + 14 + u.height < innerHeight) pop.style.top = m.bottom + 14 + "px";
      else if (m.right + 14 + u.width < innerWidth - 12) pop.style.left = m.right + 14 + "px";
      else if (m.left - 14 - u.width > 12) pop.style.left = m.left - 14 - u.width + "px";
    }
    if (edit) {
      const x = pop.querySelector(".ned");
      x.focus();
      x.setSelectionRange(x.value.length, x.value.length);
    }
  }, noteList2 = function(at3) {
    close2();
    pop = el("div", "pop info nlist");
    const N = notes.filter((n) => showDone || n.st != "zu"), z = notes.filter((n) => n.st == "zu").length, h = el("h4");
    h.append("Notizen", el("span", "dim", openN().length + " offen"));
    pop.append(h);
    if (!N.length) pop.append(el("div", "dim", "Keine offenen Notizen."));
    for (const n of N) {
      const b = btn("nl1", null, () => {
        close2();
        const p = pinVon(n);
        if (p) {
          p.scrollIntoView({ block: "center" });
          thread22(n, p);
        }
      });
      const k2 = el("span", "pin " + n.st);
      if (n.st == "fertig" || n.st == "zu") k2.innerHTML = ic("check");
      else k2.textContent = n.id;
      const t = el("span");
      t.append(el("span", "", n.text), el("span", "sub", n.n + " · " + ST[n.st].split(".")[0].split(",")[0]));
      b.append(k2, t);
      pop.append(b);
    }
    const a = el("div", "acts"), of = notes.filter((n) => n.st == "offen").length;
    if (of) a.append(btn("sbtn", of > 1 ? `Alle ${of} an Forge senden` : "An Forge senden", () => {
      close2();
      sendAll2();
    }));
    if (openN().length) a.append(btn("sbtn", "Alle erledigt", () => {
      close2();
      const old = notes.map((n) => n.st);
      notes.forEach((n) => {
        if (n.st != "arbeitet") n.st = "zu";
      });
      pins2();
      toast2("Alle Notizen erledigt", "Rückgängig", () => {
        notes.forEach((n, i) => n.st = old[i]);
        pins2();
      });
    }));
    if (z) a.append(btn("sbtn", showDone ? "Erledigte ausblenden" : z + " erledigte zeigen", () => {
      showDone = !showDone;
      noteList2(at3);
    }));
    pop.append(a);
    const q = at3.getBoundingClientRect();
    place2(q.right - 310, q.bottom + 6);
  }, sendAll2 = function() {
    notes.forEach((n) => {
      if (n.st == "offen") n.st = "wartet";
    });
    pins2();
    nextNote2();
  }, change2 = function(n) {
    const t = (n.last || n.text).toLowerCase(), q = (n.last || n.text).match(/[„"“‚']([^“”"’']+)[“”"’']/), e = n.sel && V?.sh.querySelector(n.sel), c = {}, said = [];
    let text;
    if (!e) return null;
    const ch = n.sel == ".h", ba = n.sel.startsWith(".h>"), cs = getComputedStyle(e);
    const K = { blau: "#1d5fbf", rot: "#c23b2e", "grün": "#2c7a4b", orange: "#d9722b", gelb: "#b98a0c", schwarz: "#111111", "weiß": "#ffffff", grau: "#5d6b73", lila: "#6a4bc0", rosa: "#c2508a", "türkis": "#0f8f86" };
    if (/größer|groesser|riesig|höher/.test(t)) {
      if (ch) c.height = Math.round(parseFloat(cs.height) * 1.35) + "px";
      else c.fontSize = Math.round(parseFloat(cs.fontSize) * (/viel|riesig/.test(t) ? 1.8 : 1.35)) + "px";
      said.push("größer");
    } else if (/kleiner|niedriger/.test(t)) {
      if (ch) c.height = Math.round(parseFloat(cs.height) * 0.75) + "px";
      else c.fontSize = Math.round(parseFloat(cs.fontSize) * 0.75) + "px";
      said.push("kleiner");
    }
    const col = Object.keys(K).find((k2) => t.includes(k2));
    if (col) {
      if (ch || ba) c["--bar"] = K[col];
      else c.color = K[col];
      said.push(col);
    }
    if (/fett|dicker/.test(t)) {
      c.fontWeight = "700";
      said.push("fett");
    } else if (/dünn/.test(t)) {
      c.fontWeight = "300";
      said.push("dünner");
    }
    if (/mitte|mittig|zentrier/.test(t) && !ch && !ba) {
      c.textAlign = "center";
      said.push("mittig");
    }
    if (/weg\b|entfern|lösch|ausblend/.test(t)) {
      c.display = "none";
      said.push("ausgeblendet");
    }
    if (q && !ch && !ba) {
      text = q[1];
      said.push(`„${text}“`);
    }
    return said.length ? { sel: n.sel, css: c, text, said } : null;
  }, nextNote2 = function() {
    if (busy || asking) return;
    const n = notes.find((x) => x.st == "wartet");
    if (!n) return;
    n.st = "arbeitet";
    if (panel != "Vorschau") {
      at2 = 99;
      open2("Vorschau");
    }
    pins2();
    const c = change2(n), w = n.last || n.text, card = btn("me no", null, () => {
      if (panel != "Vorschau") open2("Vorschau");
      setTimeout(() => {
        const p = pinVon(n);
        if (p) {
          p.scrollIntoView({ block: "center" });
          thread22(n, p);
        }
      }, 60);
    }), hd = el("span", "nh");
    hd.innerHTML = ic("aim");
    hd.append(n.n);
    card.append(hd, el("span", "", w));
    if (n.img && !n.last) {
      const m = el("img", "nimg");
      m.src = n.img;
      m.alt = "";
      card.append(m);
    }
    n.last = null;
    const done = (t) => ({ do: () => {
      n.st = "fertig";
      n.re.push({ t });
      pins2();
    } }), css = c && Object.entries(c.css).filter(([k2]) => k2 != "--bar").map(([k2, v]) => `+   ${k2.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase())}: ${v};`);
    let seq;
    if (c) {
      if (c.css["--bar"]) css.push(`+   --balken: ${c.css["--bar"]};`);
      const lines = [...css.map((x) => ["a", x]), ...c.text ? [["a", `+ ${c.text}`]] : []], file = c.text && !css.length ? "src/seite.ts" : "src/anzeige.css", say = `${n.n} ist jetzt ${c.said.join(" und ")}.`;
      seq = [{ think: `Gemeint ist „${n.n}“ auf der Seite. Gewünscht: ${w}. Das steht in ${file}, eine kleine Änderung reicht.`, t: "2 Sek." }, { s: ["pen", "Geändert", file, `+${lines.length} −${lines.length}`], m: 1, wait: 600, diff: [["g", `  ${c.sel} {`], ...lines, ["g", "  }"]] }, { do: () => {
        mods.push(c);
        XH.push({ t: n.n.replace("Bereich um ", "") + " geändert", v: 1, m: [...mods] });
        let d = D.find((x) => x[0] == file);
        if (!d) D.push(d = [file, 0, 0]);
        d[1] += lines.length;
        d[2] += lines.length;
        d.push(...lines);
        top2();
        side2();
        at2 = 99;
        if (panel == "Vorschau") pan2();
      } }, { say }, done(say), { end2: ["3 Sek.", [[file, lines.length, lines.length]]] }];
    } else {
      const say = "Im Entwurf arbeitet kein Modell. Er versteht nur: größer, kleiner, Farben, fett, mittig, weg und neuen Text in Anführungszeichen. Im echten Forge kannst du schreiben, was du willst.";
      seq = [{ think: `Gemeint ist „${n.n}“. Gewünscht: ${w}.`, t: "1 Sek." }, { say }, done(say)];
    }
    run(w, { card, seq, stop: () => {
      if (n.st == "arbeitet") {
        n.st = "offen";
        pins2();
      }
    } });
  }, toBg2 = function() {
    stOpen = false;
    job2({ n: chat(1).c.t, d: "Ganzer Auftrag", t: "läuft", run: 1, chat: 1 });
    view = "neu";
    draw2();
    toast2("Der Auftrag läuft im Hintergrund weiter", "Ansehen", () => open2("Hintergrund"));
    $("#txt").focus();
  }, feld2 = function(sanft) {
    const x = $("#txt"), a = x.offsetHeight, S = $("#scroll"), st = S.scrollTop;
    x.style.transition = "";
    x.style.height = "24px";
    const n = x.scrollHeight, h = klein && n > 24 ? 24 : fh ? Math.min(fh, innerHeight * 0.7) : Math.min(n, Math.max(120, Math.floor(innerHeight / 3 / 24) * 24));
    if (sanft && !RM.matches && a != h) {
      x.style.height = a + "px";
      S.scrollTop = st;
      x.offsetHeight;
      x.style.transition = `height ${sanft == 2 ? 0.12 : 0.24}s cubic-bezier(.3,.7,.3,1)`;
    } else {
      x.style.height = a + "px";
      S.scrollTop = st;
    }
    x.style.height = h + "px";
    x.style.overflowY = n > h + 2 && !klein ? "auto" : "hidden";
    if (klein) x.scrollTop = x.scrollLeft = 0;
    const z = Math.round(n / 24), b = $("#fk");
    b.hidden = !(z > 3 || klein && z > 1);
    b.innerHTML = (klein ? `<span>${x.value.split("\n").length > 1 ? x.value.split("\n").length : z} Zeilen</span>` : "") + ic("down");
    b.classList.toggle("zu", klein);
    const t = klein ? "Textfeld aufklappen" : "Textfeld verkleinern";
    b.setAttribute("aria-label", t);
    b.title = t;
    $(".box").classList.toggle("klein", klein && z > 1);
  }, benenne2 = function(c) {
    const n = thema(c.q);
    if (!n || c.t != "Neuer Chat") return;
    c.t = n;
    const z = document.querySelector(`#list [data-k="c${c.id}"] .t`);
    titelWechsel(z, n);
    if (cur == c.id && view == "chat") titelWechsel($("#top .ttl"), n);
  }, show2 = function(v) {
    $("#old").hidden = v != "alt";
    $("#app").hidden = v == "alt";
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view == v));
  }, setAk2 = function(a) {
    document.documentElement.dataset.akzent = a;
    try {
      localStorage.setItem("fa", a);
    } catch {
    }
    $("#ak").innerHTML = AK.map((x) => `<button data-a="${x[0]}" aria-pressed="${x[0] == a}"><span class="dot" style="background:${x[2]}"></span>${x[1]}</button>`).join("");
    document.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => setAk2(b.dataset.a));
  };
  var side = side2, drop = drop2, move = move2, kill = kill2, cmenu = cmenu2, close = close2, place = place2, menu = menu2, toast = toast2, md = md2, diff = diff2, num = num2, pm = pm2, erg = erg2, bars = bars2, box = box2, gelesen = gelesen2, inhalt = inhalt2, step = step2, liveStep = liveStep2, endRow = endRow2, thread = thread3, from = from2, own = own2, top = top2, settings = settings2, leiste = leiste2, fresh = fresh2, memWeg = memWeg2, memWo = memWo2, memKarte = memKarte2, mem = mem2, draw = draw2, stat = stat2, dock = dock2, griff = griff2, open = open2, doors = doors2, pan = pan2, job = job2, jobDone = jobDone2, dazu = dazu2, ordWahl = ordWahl2, wmenu = wmenu2, raus = raus2, projDlg = projDlg2, weit = weit2, ordBtns = ordBtns2, ord = ord2, ordBau = ordBau2, baumNeu = baumNeu2, baum = baum2, liveMark = liveMark2, zeig = zeig2, finden = finden2, einf = einf2, fmenu = fmenu2, pick = pick2, dateiBau = dateiBau2, aimOn = aimOn2, rel = rel2, hitAt = hitAt2, target = target2, hl = hl2, aimLayer = aimLayer2, bereich = bereich2, griffe = griffe2, noteBox = noteBox2, pins = pins2, textW = textW2, weg = weg2, erledigt = erledigt2, thread2 = thread22, noteList = noteList2, sendAll = sendAll2, change = change2, nextNote = nextNote2, toBg = toBg2, feld = feld2, benenne = benenne2, show = show2, setAk = setAk2;
  const $ = (s) => document.querySelector(s), el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x != null) e.textContent = x;
    return e;
  };
  const btn = (c, x, f, lab2) => {
    const b = el("button", c, x);
    b.onclick = (e) => {
      e.stopPropagation();
      f(e);
    };
    if (lab2) b.setAttribute("aria-label", lab2);
    return b;
  };
  const P = { zit: "M3 10.5V7.8A3.6 3.6 0 0 1 6.2 4.2M3 7.8h3.4v3.4H3zM9.4 10.5V7.8a3.6 3.6 0 0 1 3.2-3.6M9.4 7.8h3.4v3.4H9.4z", at: "M10.4 8a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0zM10.4 5.6v3a1.6 1.6 0 0 0 3.2 0V8a5.6 5.6 0 1 0-2.4 4.6", pic: "M3 3h10v10H3zM3 11l3-3 2.5 2.5L10.5 8.5 13 11M6 5.8h.01", copy: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3", plus: "M8 3v10M3 8h10", search: "M7 2.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM10.300 10.300 13.500 13.500", folder: "M2 4.500V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.500 3.500H3a1 1 0 0 0-1 1z", file: "M4 2h5l3 3v9H4zM9 2v3h3", pen: "M3 13l.7-3L10.500 3.200l2.300 2.300L6 12.300zM9.300 4.400l2.300 2.300", term: "M3 4.500 6.500 8 3 11.500M8.500 12H13", check: "M3 8.500 6.500 12 13 4.500", x: "M4 4l8 8M12 4l-8 8", think: "M8 2.500v2M8 11.500v2M2.500 8h2M11.500 8h2M4.200 4.200l1.300 1.300M10.500 10.500l1.300 1.300M4.200 11.800l1.300-1.300M10.500 5.500l1.300-1.300", down: "M4 6.500 8 10.500 12 6.500", panel: "M2.500 3h11v10h-11zM10 3v10", gear: "M3 4.500h6M12 4.500h1M3 11.500h1M7 11.500h6M10.500 3v3M5.500 10v3", up: "M8 13V3.500M4 7.500l4-4 4 4", stop: "M5 5h6v6H5z", dots: "M3.500 8h.01M8 8h.01M12.500 8h.01", move: "M2 4.500V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.500 3.500H3a1 1 0 0 0-1 1zM6 9h4M8.500 7.500 10 9l-1.500 1.500", pin: "M6 2.500h4l-.5 4 2 2.500h-7l2-2.500zM8 9v4.500", trash: "M3 4.500h10M6 4.500V3h4v1.500M4.500 4.500l.5 9h6l.5-9", menu: "M2.500 4.500h11M2.500 8h11M2.500 11.500h11", clip: "M11.500 6.500 7 11a2 2 0 0 1-3-3l5-5a3 3 0 0 1 4 4l-5.500 5.500", cam: "M2.500 5h2.700l1-1.500h3.600l1 1.500h2.700v8h-11zM8 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", globe: "M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM2.500 8h11M8 2.500c3.500 3.500 3.500 7.500 0 11M8 2.500c-3.500 3.500-3.500 7.500 0 11", bg: "M6 3h7v7M13 3 7.500 8.500M10 9.500V13H3V6h3.500", again: "M12.800 6.500A5 5 0 1 0 13 9M13 3v3.500H9.500", aim: "M3 3l4 10 1.800-4.200L13 7z", book: "M8 4c-1.500-1-3.500-1.200-5.500-1v9.500c2-.2 4 0 5.500 1 1.500-1 3.500-1.200 5.500-1V3c-2-.2-4 0-5.500 1zM8 4v9.500", skill: "M8 2.500 9.600 6.100l3.900.4-2.900 2.600.8 3.900L8 11l-3.400 2 .8-3.900-2.900-2.600 3.900-.4z", plug: "M6 2.500v3M10 2.500v3M4.500 5.500h7V8a3.500 3.500 0 0 1-7 0zM8 11.500v2", pack: "M3 5h10M4.500 8h7M6 11h4", list: "M6.500 4.500H13M6.500 8H13M6.500 11.500H13M3 4.500h.01M3 8h.01M3 11.500h.01", mark: "M4.500 2.500h7v11L8 10.800 4.500 13.500z", lock: "M4 7.500h8v5.500H4zM5.500 7.500V5.500a2.500 2.500 0 0 1 5 0v2", foldplus: "M14 7.500V6a1 1 0 0 0-1-1H8L6.500 3.500H3a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h5.500M12 9.500v5M9.500 12h5", note: "M8 2.500c3.300 0 5.500 2.100 5.500 5s-2.200 5-5.500 5c-.7 0-1.400-.1-2-.3L3 13.500l.7-2.600C2.900 10 2.500 8.900 2.500 7.500c0-2.900 2.200-5 5.500-5z", ask: "M5.800 6a2.200 2.200 0 1 1 3 2.100c-.6.3-.8.7-.8 1.400M8 12h.01", phone: "M5 2.500h6v11H5zM7.300 11.500h1.400", screen: "M2.500 3.500h11v7h-11zM6 13h4M8 10.500V13" };
  const ic = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"${n == "dots" ? ' style="stroke-width:2.4"' : ""}><path d="${P[n]}"/></svg>`;
  const fo = (auf) => `<svg class="i fo${auf ? " auf" : ""}" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12V4.500a1 1 0 0 1 1-1h3.500L8 5h5a1 1 0 0 1 1 1v1.500"/><path class="fk" d="M3 5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg>`;
  const de = (n) => Math.round(n).toLocaleString("de-DE"), k = (n) => (n / 1e3).toFixed(1).replace(".", ",") + " Tsd.";
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ORT = "C:\\Projekte\\";
  let proj = [{ n: "wetter-app", o: [{ n: "wetter-app", p: ORT + "wetter-app" }], c: [{ id: 1, t: "Fehlende Stunde bei der Zeitumstellung", w: "jetzt", pm: 1 }, { id: 2, t: "Diagramm für sieben Tage", w: "2 Std.", a: 212, d: 48 }, { id: 3, t: "Offline-Modus planen", w: "Di." }] }, { n: "notizen", o: [{ n: "notizen", p: ORT + "notizen" }], c: [{ id: 4, t: "Suche findet keine Umlaute", w: "Mo.", a: 31, d: 9 }, { id: 5, t: "Export als PDF", w: "14.12.", a: 164, d: 2 }] }, { n: "Ohne Projekt", c: [{ id: 6, t: "Regex für ein Datum", w: "12.12." }] }];
  let cur = 1, view = "chat", panel = null, busy = false, runId = 0, mode = "Auto", effort = "Hoch", steps = 11, stage = -1, ids = 20;
  const live = () => busy && view == "chat" && cur == 1;
  const R = [[8.1, 7.8, 0], [12.4, 8.1, 0], [17.9, 12.4, 0], [21.3, 17.9, 0], [24, 21.3, 0], [27.8, 17.8, 6.2, "Forge hat eine lange alte Ausgabe gekürzt, um Platz zu sparen. Alles, was danach kam, musste das Modell noch einmal lesen."], [31.2, 27.8, 0], [34.5, 31.2, 0], [36.7, 34.5, 0]].map(([a, c, x, why]) => ({ a: a * 1e3, c: c * 1e3, x: x * 1e3, n: (a - c - x) * 1e3, why }));
  const sum = (f) => R.reduce((s, r) => s + f(r), 0), hit = () => Math.round(sum((r) => r.c) / sum((r) => r.a) * 100), OUT = 4310;
  const T = [["Lesen", 9, "--g1"], ["Denken", 41, "--g2"], ["Werkzeuge", 52, "--g3"], ["Schreiben", 32, "--g4"]];
  const C = [["Systemanweisung", 2500, "--g1"], ["Werkzeuge", 5300, "--g2"], ["Gelesene Dateien", 14200, "--g3"], ["Gespräch", 14700, "--g4"]], MAX = 131072;
  const D = [["test/zeit.test.ts", 22, 0, [" ", "  describe('Stundenverlauf', () => {"], ["a", "+   it('zeigt am 29. März 23 Stunden', () => {"], ["a", "+     const h = stunden('2026-03-29', 'Europe/Berlin')"], ["a", "+     expect(h).toHaveLength(23)"], ["a", "+     expect(h[2].uhr).toBe('03:00')"], ["a", "+   })"], ["g", "  Ausschnitt"]], ["src/zeit.ts", 14, 8, ["d", "- for (let i = 0; i < 24; i++) {"], ["d", "-   d.setHours(i)"], ["a", "+ const ende = tagesEnde(tag, zone)"], ["a", "+ for (let t = start; t < ende; t += STUNDE) {"], ["a", "+   liste.push({ t, uhr: uhrzeit(t, zone) })"], ["g", "  Ausschnitt"]], ["src/verlauf.ts", 3, 5, ["d", "- const i = jetzt.getHours()"], ["a", "+ const i = liste.findIndex((h) => h.t > jetzt) - 1"], ["g", "  Ausschnitt"]]];
  const F = [["src/zeit.ts", 148, 37, ["export function stunden(tag: string, zone: string) {", "  const liste: Stunde[] = []", "  for (let i = 0; i < 24; i++) {", "    const d = new Date(tag)", "    d.setHours(i)", "    liste.push({", "      t: d.getTime(),", "      uhr: d.getHours()", "    })", "  }", "  return liste", "}"]], ["src/verlauf.ts", 201, 86, ["export function ausschnitt(liste: Stunde[]) {", "  const jetzt = new Date()", "  const i = jetzt.getHours()", "  const ab = liste.slice(i)", "  const letzte = new Date(ab[ab.length - 1].t)", "  return [", "    ab,", "    letzte.getHours()", "  ]", "}"]], ["test/zeit.test.ts", 63, 1, ["import { describe, expect, it } from 'vitest'", "import { stunden } from '../src/zeit'", "", "describe('Stundenverlauf', () => {", "  it('zeigt an einem normalen Tag 24 Stunden', () => {", "    const h = stunden('2026-03-12', 'Europe/Berlin')", "    expect(h).toHaveLength(24)", "  })"]]];
  const F2 = [["test/zeit.test.ts", 85, 1, ["import { describe, expect, it } from 'vitest'", "import { stunden } from '../src/zeit'", "", "describe('Stundenverlauf', () => {", "  it('zeigt am 29. März 23 Stunden', () => {", "    const h = stunden('2026-03-29', 'Europe/Berlin')", "    expect(h).toHaveLength(23)", "    expect(h[2].uhr).toBe('03:00')", "  })"]]];
  const tot = (i) => D.reduce((s, f) => s + f[i], 0);
  const LOG = [
    { me: "Im Stundenverlauf fehlt am 29. März eine Stunde, und danach ist alles verschoben. Finde das und bau einen Test dafür." },
    { s: ["mark", "Erinnert", "Antworten kurz und auf Deutsch", ""], v: ["erin", [6, 3, 8]] },
    { s: ["think", "Nachgedacht", "", "6 Sek."], d: "Am 29. März 2026 ist Zeitumstellung. Um 2 Uhr springt die Uhr auf 3 Uhr, der Tag hat nur 23 Stunden. Wenn der Code immer 24 Stunden zählt, verrutscht alles danach. Zuerst die Stellen suchen, die Stunden zählen." },
    { s: ["file", "Gelesen", "src/zeit.ts", "148 Zeilen"], m: 1, read: F[0] },
    { s: ["file", "Gelesen", "src/verlauf.ts", "201 Zeilen"], m: 1, read: F[1] },
    { s: ["file", "Gelesen", "test/zeit.test.ts", "63 Zeilen"], m: 1, read: F[2] },
    { s: ["search", "Gesucht", "getHours|setHours", "4 Treffer"], m: 1, v: ["hits", { q: "getHours|setHours", files: [["src/zeit.ts", [[41, "    d.setHours(i)"], [44, "      uhr: d.getHours()"]]], ["src/verlauf.ts", [[88, "  const i = jetzt.getHours()"], [93, "    letzte.getHours()"]]]] }] },
    { p: "Der Verlauf zählt immer 24 Stunden mit `setHours()`. Am 29. März gibt es 2 Uhr nicht, deshalb fehlt ein Eintrag und alle späteren rutschen um eine Stunde. Ich schreibe zuerst einen Test, der genau das zeigt." },
    { s: ["pen", "Geändert", "test/zeit.test.ts", "+22"], m: 1, diff: 0 },
    { s: ["term", "Ausgeführt", "npm test", "1 rot, wie erwartet"], m: 1, bad: 1, v: ["cmd", { cmd: "npm test", ms: "3,4 Sek.", code: 1, out: "✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\nFAIL  test/zeit.test.ts\n  zeigt am 29. März 23 Stunden\n  erwartet 23, bekommen 24\n\n48 bestanden, 1 rot" }] },
    { s: ["pen", "Geändert", "src/zeit.ts", "+14 −8"], m: 1, diff: 1 },
    { s: ["pen", "Geändert", "src/verlauf.ts", "+3 −5"], m: 1, diff: 2 },
    { s: ["check", "Geprüft", "npm test", "49 grün"], m: 1, ok: 1, v: ["cmd", { cmd: "npm test", ms: "3,1 Sek.", code: 0, out: "✓ test/zeit.test.ts     8 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\n49 bestanden" }] },
    { s: ["cam", "Screenshots", "localhost:5173", ""], m: 1, img: [1, 0, 2, 3, 4] },
    { p: "Behoben. Der Verlauf zählt jetzt echte Stunden zwischen Tagesanfang und Tagesende in deiner Zeitzone. Am 29. März sind das 23, am 25. Oktober 25. Der neue Test deckt die Umstellung im März ab, den Oktober noch nicht." },
    { end: 1 },
    { s: ["mark", "Gemerkt", "Zeitumstellung: Stunden nie mit setHours zählen", ""], v: ["mem", 1] }
  ];
  const LOG2 = [
    { me: "Bau ein Diagramm für die nächsten sieben Tage ein. Schau vorher nach, welche Wetterdaten wir kostenlos bekommen." },
    { s: ["list", "Etappen geplant", "3 Etappen", ""], v: ["list", { list: ["Datenquelle finden und testen", "Abruf und Diagramm bauen", "Prüfen, auch auf dem Handy"] }] },
    { s: ["skill", "Skill geladen", "diagramme", "1.240 Token"], m: 1, v: ["text", { x: ["Regeln für Diagramme in diesem Projekt: `src/diagramm/` benutzt reines SVG, keine Bibliothek.", "Achsen beschriften, Farben aus `anzeige.css`, höchstens zwei Linien."] }] },
    { s: ["globe", "Im Web gesucht", "kostenlose Wetter-API 7 Tage ohne Schlüssel", "3 Ergebnisse"], v: ["web", { list: [["Wetterdaten offen und ohne Anmeldung", "beispiel-wetter.test/docs", "Vorhersage für 16 Tage, stündlich und täglich, ohne Schlüssel für private Projekte."], ["Vergleich: fünf freie Wetterdienste", "beispiel-blog.test/wetter-api", "Nur zwei liefern Tageswerte ohne Anmeldung."], ["Tageswerte abrufen, Beispiel in TypeScript", "beispiel-code.test/tageswerte", "fetch mit latitude, longitude und daily=temperature_2m_max."]] }] },
    { s: ["globe", "Webseite gelesen", "beispiel-wetter.test/docs", "3.100 Token"], v: ["page", { t: "Wetterdaten: Tageswerte", u: "beispiel-wetter.test/docs", x: ["Adresse: `/v1/forecast?latitude=…&longitude=…&daily=…`", "`temperature_2m_max` und `temperature_2m_min` in Grad Celsius, `precipitation_sum` in Millimeter.", "Grenze: 10.000 Abrufe am Tag. Antworten eine Stunde zwischenspeichern."] }] },
    { s: ["term", "Ausgeführt", "curl …/v1/forecast", "Fehler 6"], m: 1, bad: 1, v: ["cmd", { cmd: 'curl -s "https://api.beispiel-wetter.test/v1/forecast?daily=temperature_2m_max"', ms: "0,3 Sek.", code: 6, out: "curl: (6) Host nicht gefunden: api.beispiel-wetter.test" }] },
    { p: "Der Rechnername in der Anleitung ist veraltet. Ich nehme die Adresse ohne `api.` davor und speichere die Antwort eine Stunde." },
    { s: ["plug", "Werkzeug benutzt", "datenbank · abfragen", "3 Zeilen"], v: ["table", { kv: [["Server", "datenbank"], ["Abfrage", "select name, breite, laenge from orte limit 3", 1]], head: ["name", "breite", "laenge"], rows: [["Neustadt", "50.94", "6.96"], ["Bremen", "53.08", "8.80"], ["Jena", "50.93", "11.59"]] }] },
    { s: ["file", "Neu angelegt", "src/diagramm/woche.ts", "+148"], m: 1, diff: [["a", "+ export function wochenDiagramm(tage: Tag[], breite = 640) {"], ["a", "+   const max = Math.max(...tage.map((t) => t.max))"], ["a", "+   const min = Math.min(...tage.map((t) => t.min))"], ["a", "+   return svg(breite, 220, [linie(tage, max, min), achse(tage)])"], ["a", "+ }"], ["g", "  … 143 weitere Zeilen"]] },
    { s: ["pen", "Geändert", "src/verlauf.ts", "+64 −48"], m: 1, diff: [["d", "- zeichne(stunden(tag, zone))"], ["a", "+ zeichne(ansicht === 'woche' ? wochenDiagramm(tage) : stunden(tag, zone))"], ["g", "  … 110 weitere Zeilen"]] },
    { s: ["pack", "Verlauf zusammengefasst", "", "52 Tsd. → 19 Tsd."], v: ["sum", { vor: 52300, nach: 18900, x: ["Ziel: Diagramm für sieben Tage, Daten ohne Anmeldung, eine Stunde Zwischenspeicher.", "Fertig: Abruf, `woche.ts`, Umschalter. Offen: Test und Handy-Ansicht."] }] },
    { s: ["check", "Geprüft", "npm test", "46 grün"], m: 1, ok: 1, v: ["cmd", { cmd: "npm test", ms: "3,0 Sek.", code: 0, out: "✓ test/diagramm.test.ts  5 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\n46 bestanden" }] },
    { s: ["mark", "Gemerkt", "Wetterdienst: Adresse ohne „api.“ davor", ""], v: ["mem", 2] },
    { p: "Das Diagramm ist da. Über dem Stundenverlauf kannst du jetzt zwischen „Tag“ und „Woche“ umschalten, die Daten werden höchstens einmal pro Stunde geholt." },
    { end2: ["4 Min. 52 Sek.", [["src/diagramm/woche.ts", 148, 0], ["src/verlauf.ts", 64, 48]], 46] }
  ];
  const LOG6 = [
    { me: "hallo moiin" },
    { p: "Moin! Was steht an?" },
    { me: "Wie sieht ein Regex für ein Datum wie 2026-12-24 aus?" },
    { p: "`^\\d{4}-\\d{2}-\\d{2}$` prüft die Form: vier Ziffern, zwei, zwei, mit Bindestrich dazwischen. Ob es den Tag wirklich gibt, prüft ein Regex nicht. Dafür nimm in JavaScript `!Number.isNaN(Date.parse(text))`." }
  ];
  const LOG3 = [
    { me: "Bau einen Hinweis ein, wenn die App offline ist. Nimm dafür die Farben aus unserem design-system." },
    { s: ["search", "Gesucht", "offline|navigator.onLine", "2 Treffer"], m: 1, v: ["hits", { q: "offline|onLine", files: [["src/anzeige.ts", [[58, "  // offline: noch offen"], [71, "  if (!navigator.onLine) return ab"]]]] }] },
    { p: "Die Farben liegen nicht in `wetter-app`, sondern im Nachbarordner `design-system`. Der gehört noch nicht zum Projekt." }
  ];
  const LOG3J = [
    { s: ["file", "Gelesen", "design-system/farben.css", "38 Zeilen"], m: 1, f: "design-system//farben.css", read: ["farben.css", 38, 1, [":root {", "  --hinweis: #b7791f;", "  --hinweis-grund: #fdf3dc;", "  --fehler: #b93a31;", "  --ok: #2c7a4b;", "}"]] },
    { p: "Gefunden. Für den Offline-Hinweis nehme ich `--hinweis` auf `--hinweis-grund`, so steht es auch in der Anleitung des design-systems." }
  ];
  const LOG3N = [{ p: "Gut, ich bleibe in `wetter-app` und nehme die Farben, die dort schon benutzt werden." }];
  const STAGES = ["Fall verstehen", "Test für Oktober schreiben", "Prüfen und ansehen"];
  const NEXT = [
    { st: 0 },
    { think: "Der Oktober-Tag hat 25 Stunden, 2 Uhr kommt zweimal vor. Der Test muss prüfen, dass beide Einträge da sind. In der Anzeige stünde dann zweimal 02:00, das verwirrt. Wie die zweite Stunde heißen soll, entscheidet besser der Mensch.", t: "5 Sek." },
    { s: ["file", "Gelesen", "test/zeit.test.ts", "85 Zeilen"], m: 1, read: F2[0], wait: 500 },
    { ask: "Am 25. Oktober gibt es 2 Uhr zweimal. Wie soll die zweite heißen?", o: ["02:00 (Winterzeit)", "02:00 noch einmal", "2b Uhr"] },
    { st: 1 },
    { s: ["pen", "Geändert", "test/zeit.test.ts", "+16"], m: 1, wait: 900, plus: 1, diff: [[" ", "    expect(h[2].uhr).toBe('03:00')"], [" ", "  })"], ["a", "+  it('zeigt am 25. Oktober 25 Stunden', () => {"], ["a", "+    const h = stunden('2026-10-25', 'Europe/Berlin')"], ["a", "+    expect(h).toHaveLength(25)"], ["a", "+    expect(h[2].uhr).toBe('02:00')"], ["a", "+    expect(h[3].uhr).toBe('02:00 (Winterzeit)')"], ["a", "+  })"], ["g", "  … 10 weitere Zeilen"]] },
    { st: 2 },
    { s: ["term", "Prüft", "npm test", ""], m: 1, wait: 9e3, bg: 1, lines: ["$ npm test", "", "  vitest 5.0.3", "", "✓ test/zeit.test.ts  9 Tests", "  test/verlauf.test.ts", "  test/verlauf.test.ts  7 von 18", "✓ test/verlauf.test.ts  18 Tests", "  test/anzeige.test.ts", "  test/anzeige.test.ts  12 von 23", "✓ test/anzeige.test.ts  23 Tests"], done: ["check", "Geprüft", "npm test", "50 grün"], ok: 1, v: ["cmd", { cmd: "npm test", ms: "9,0 Sek.", code: 0, out: "✓ test/zeit.test.ts     9 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\n50 bestanden" }] },
    { s: ["cam", "Screenshot", "localhost:5173", ""], m: 1, wait: 700, img: [2] },
    { say: "Der Oktober ist jetzt auch abgedeckt. Am 25. Oktober hat der Tag 25 Stunden, und 2 Uhr kommt zweimal vor. Die zweite heißt in der Anzeige „@@“.\n\nDer Code von vorhin rechnet den Fall schon richtig, dort war nichts zu ändern. Rechts in der Vorschau kannst du zwischen den Tagen umschalten." },
    { end2: 1 },
    { merk: 1 }
  ];
  let jobs = [{ n: "Entwicklungsserver", d: "npm run dev", t: "4 Min.", run: 1, srv: 1 }, { n: "Abhängigkeiten installieren", d: "npm install", t: "22 Sek." }];
  const running = () => jobs.filter((j) => j.run).length;
  const chat = (id) => {
    for (const p of proj) for (const c of p.c) if (c.id == id) return { p, c };
  };
  let hierNeu = 0;
  let pop;
  let tt;
  const no = () => toast2("Im Entwurf nicht ausgebaut");
  const RM = matchMedia("(prefers-reduced-motion:reduce)"), SEEN = {};
  const IO = new IntersectionObserver((E) => {
    let k2 = 0;
    for (const e of E) if (e.isIntersecting) {
      IO.unobserve(e.target);
      const f = e.target.los, d = k2++ * 60;
      f && setTimeout(f, d);
    }
  });
  const row2 = (l, rr) => {
    const d = el("div", "vh");
    d.append(l, el("span", "dim", rr || ""));
    return d;
  };
  const VIEW = {
    mem: (id) => memKarte2(M.find((m) => m.id == id)),
    erin: (ids2) => {
      const w = el("div");
      for (const id of ids2) {
        const m = M.find((x) => x.id == id);
        if (!m) continue;
        const b = btn("or er", null, () => {
          memAuf = id;
          memTab = "Gemerkt";
          memQ = "";
          memArt = "Alle";
          view = "mem";
          draw2();
        });
        b.innerHTML = ic(ART[m.a]);
        b.append(el("span", "nm", m.t), el("span", "dim", m.p || "überall"));
        b.title = "Im Gedächtnis ansehen";
        w.append(b);
      }
      w.append(el("div", "dim erh", "Passend zum Auftrag ausgesucht, zusammen 210 Token."));
      return w;
    },
    cmd({ cmd, ms, code, out }) {
      const w = el("div"), c = el("code", "", cmd);
      w.append(row2(c, `${code ? "Fehler " + code : "Ohne Fehler"} · ${ms}`));
      const p = el("pre");
      for (const l of out.split("\n")) p.append(el("span", /^\s*(✓|\+ )/.test(l) ? "good" : /FAIL|✗|Error|erwartet|nicht gefunden/.test(l) ? "err" : /^\s*(\d+ (bestanden|rot)|Dauer)/.test(l) ? "b" : "", l + "\n"));
      w.append(p);
      return w;
    },
    hits({ q, files }) {
      const w = el("div"), re = new RegExp("(" + q + ")");
      for (const [f, ls] of files) {
        w.append(row2(el("span", "m", f), ls.length + (ls.length > 1 ? " Treffer" : " Treffer")));
        const d = el("div", "dif");
        for (const [n, t] of ls) {
          const x = el("div");
          x.append(el("span", "ln", String(n)));
          t.split(re).forEach((k2, i) => x.append(i % 2 ? el("mark", "", k2) : k2));
          d.append(x);
        }
        w.append(d);
      }
      return w;
    },
    ask({ q, o, a }) {
      const w = el("div");
      w.append(el("div", "b", q));
      for (const x of [.../* @__PURE__ */ new Set([...o, a])]) {
        const d = el("div", "op" + (x == a ? " on" : ""));
        d.innerHTML = x == a ? ic("check") : "<span></span>";
        d.append(el("span", "", x));
        w.append(d);
      }
      return w;
    },
    web({ list }) {
      const w = el("div");
      list.forEach(([t, u, x]) => {
        const d = el("div", "wr");
        d.append(el("div", "b", t), el("div", "dim", u), el("div", "", x));
        w.append(d);
      });
      return w;
    },
    page({ t, u, x }) {
      const w = el("div");
      w.append(row2(el("span", "b", t), u));
      for (const q of x) w.append(md2(el("p"), q));
      return w;
    },
    kv({ list }) {
      const w = el("div", "kvs");
      for (const [a, b, m] of list) w.append(el("span", "dim", a), el("span", m ? "m" : "", b));
      return w;
    },
    table({ head, rows, kv: kv2 }) {
      const w = el("div");
      if (kv2) w.append(VIEW.kv({ list: kv2 }));
      const t = el("table"), h = el("tr");
      head.forEach((x) => h.append(el("th", "", x)));
      t.append(h);
      for (const z of rows) {
        const y = el("tr");
        z.forEach((x) => y.append(el("td", "", x)));
        t.append(y);
      }
      const o = el("div", "tw2");
      o.append(t);
      w.append(o);
      return w;
    },
    list({ list }) {
      const w = el("div");
      list.forEach((x, i) => {
        const d = el("div", "op");
        d.innerHTML = `<span class="nr">${i + 1}</span>`;
        d.append(el("span", "", x));
        w.append(d);
      });
      return w;
    },
    text({ x }) {
      const w = el("div");
      for (const q of [].concat(x)) w.append(md2(el("p"), q));
      return w;
    },
    sum({ vor: vor2, nach, x }) {
      const w = el("div");
      w.append(VIEW.kv({ list: [["Vorher", de(vor2) + " Token"], ["Nachher", de(nach) + " Token"], ["Kostet", "Einmal neu lesen, danach geht es schneller"]] }), el("div", "b", "Was Forge sich gemerkt hat"));
      for (const q of x) w.append(md2(el("p"), q));
      return w;
    }
  };
  const JETZT = { "Geändert": "Ändert", "Gelesen": "Liest", "Gesucht": "Sucht", "Neu angelegt": "Legt an", "Ausgeführt": "Führt aus", "Geprüft": "Prüft", "Screenshot": "Macht Screenshot", "Screenshots": "Macht Screenshots", "Gemerkt": "Merkt sich" };
  const gut = (n, key) => {
    const s = el("span", "good");
    s.append(erg2(n + " Tests grün", key && key + "t"));
    return s;
  };
  let extra = [], oFile = 1;
  let frage3 = "";
  const SET = [["Modell", [["Nachdenken anpassen", "In Suchrunden kurz, nach Fehlern länger", 1], ["Modell beim Start laden", "Der erste Auftrag beginnt dann ohne Wartezeit", 1]]], ["Verhalten", [["Nach jeder Änderung prüfen", "Führt den Prüfbefehl des Projekts aus", 1], ["Zweite Prüfung durch ein frisches Gespräch", "Gründlicher, kostet einmal neu einlesen", 0], ["In einer Kopie arbeiten", "Du übernimmst die Änderungen am Ende", 0]]], ["Aussehen", [["Hell und dunkel wie Windows", "", 1], ["Token pro Sekunde anzeigen", "Unter dem Eingabefeld", 1], ["Webseiten automatisch in der Vorschau öffnen", "Sobald Forge eine baut oder ändert", 1]]], ["Handy und Updates", [["Zugriff vom Handy", "Nur im Heimnetz oder über VPN", 1], ["Nach Updates suchen", "", 1]]]];
  const ART = { Regel: "list", Lösung: "check", Fakt: "note" };
  let memId = 20, memTab = "Gemerkt", memQ = "", memArt = "Alle", memAuf = null, M = [
    { id: 1, a: "Lösung", p: "wetter-app", n: 0, w: "heute", c: 1, neu: 1, t: "Zeitumstellung: Stunden nie mit setHours zählen", x: "Am 29. März hat der Tag 23 Stunden, am 25. Oktober 25. Immer vom Tagesanfang bis zum Tagesende in echten Stunden zählen, in der Zeitzone des Benutzers." },
    { id: 2, a: "Fakt", p: "wetter-app", n: 2, w: "heute", c: 2, t: "Wetterdienst: Adresse ohne „api.“ davor", x: "Die Anleitung nennt den falschen Namen. Erreichbar ist der Dienst nur ohne „api.“, höchstens 10.000 Abrufe am Tag." },
    { id: 3, a: "Regel", p: "wetter-app", n: 9, w: "18.12.", c: 2, t: "Diagramme sind reines SVG, keine Bibliothek", x: "Farben kommen aus anzeige.css, höchstens zwei Linien je Diagramm." },
    { id: 4, a: "Lösung", p: "wetter-app", n: 0, w: "11.12.", t: "Tests mit Uhrzeit: Uhr vor dem Import anhalten", x: "Sonst merkt sich das Modul schon die echte Zeit, und der Test ist nur manchmal grün." },
    { id: 5, a: "Lösung", p: "notizen", n: 3, w: "Mo.", c: 4, t: "Umlaute vor dem Vergleich angleichen", x: "Beide Texte mit normalize('NFC') umwandeln, sonst findet die Suche „Tür“ nicht." },
    { id: 6, a: "Regel", p: "", n: 57, w: "02.12.", t: "Antworten kurz und auf Deutsch", x: "Erst das Ergebnis, dann höchstens drei Sätze dazu." },
    { id: 7, a: "Regel", p: "", n: 12, w: "02.12.", t: "Vor dem Löschen von Dateien immer fragen", x: "Gilt auch für ganze Ordner und für git reset." },
    { id: 8, a: "Fakt", p: "", n: 21, w: "04.12.", t: "Auf diesem PC läuft Node 24 mit npm", x: "Kein pnpm und kein yarn. Der Entwicklungsserver nutzt Port 5173." }
  ];
  const DAT_L = [["handbuch-wetterdienst.txt", 214, "20.12.", ["Tageswerte kommen in UTC, erst in die Ortszeit umrechnen", "Fehlercode 429 heißt: eine Minute warten", "Niederschlag unter 0,1 mm meldet der Dienst als 0"]], ["notizen-typescript.md", 86, "09.12.", ["satisfies prüft den Typ, ohne ihn zu verbreitern", "Leere Arrays immer mit Typ anlegen"]]];
  let speed = 0;
  const avg = 78;
  const kv = (a, b, sw2) => {
    const d = el("div", "kv"), s = el("span");
    if (sw2) {
      const q = el("i", "sw");
      q.style.background = `var(${sw2})`;
      s.append(q);
    }
    s.append(a);
    d.append(s, el("b", "", b));
    return d;
  };
  const bar = (a, t) => {
    const d = el("div", "sum");
    for (const [n, v, c] of a) {
      const i = el("i");
      i.style.cssText = `background:var(${c});width:${v / t * 100}%`;
      i.title = n;
      d.append(i);
    }
    return d;
  };
  document.querySelectorAll("#stat button").forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    const was = b.getAttribute("aria-expanded");
    close2();
    if (was) return;
    b.setAttribute("aria-expanded", "true");
    pop = el("div", "pop info");
    const h = el("h4");
    if (b.dataset.i == "tok") {
      h.append("Geschwindigkeit");
      pop.append(h, kv("Live", (live() ? speed : 0) + " Tok/s"), kv("Durchschnitt", avg + " Tok/s"), kv("Schritte", String(steps)), kv("Erstes Wort nach", "1,1 Sek."), kv("Zeit im Modell", "1 Min. 22 Sek."), kv("Zeit in Werkzeugen", "52 Sek."));
    }
    if (b.dataset.i == "cache") {
      h.append("Token", el("span", "dim", de((sum((r2) => r2.a) + OUT) / 1e3) + " Tsd."));
      pop.append(h, kv("Aus dem Cache", de(sum((r2) => r2.c))), kv("Neu dazugekommen", de(sum((r2) => r2.n))), kv("Unnötig neu gelesen", de(sum((r2) => r2.x))), kv("Geschrieben", de(OUT)));
    }
    if (b.dataset.i == "ctx") {
      const t = C.reduce((s, x) => s + x[1], 0);
      h.append("Kontext", el("span", "dim", k(t) + " von 131 Tsd."));
      pop.append(h, bar(C, MAX), ...C.map((x) => kv(x[0], de(x[1]), x[2])));
    }
    pop.append(btn("all", "Ganze Analyse öffnen", () => {
      close2();
      open2("Analyse");
    }));
    const r = b.getBoundingClientRect();
    place2(r.left + r.width / 2 - 155, r.top - 8, 1);
  });
  let asking = null, stOpen = false;
  const TABS = ["Vorschau", "Änderungen", "Analyse", "Hintergrund"];
  let pw = {};
  let sw = 252;
  try {
    sw = +localStorage.getItem("sw") || 252;
  } catch {
  }
  const sb = () => innerWidth <= 820 || $("#app").classList.contains("slim") ? 0 : sw, ord0 = () => $("#pan").style.setProperty("--pw", weit2().w + "px");
  let last = "Vorschau", slide, datei = null, vor = "Vorschau";
  let sel = 5, day = 1, phone = false, aiming = false, at2 = 99, mods = [], XH = [], notes = [], nid = 0, showDone = false, V = null;
  const hist = () => [{ t: "Vorher", v: 0 }, { t: "Test geschrieben", v: 0 }, { t: "zeit.ts geändert", v: 1 }, { t: "verlauf.ts geändert", v: 1 }, ...XH].map((h) => ({ m: [], ...h }));
  async function bgStart(t) {
    const j = job2({ n: t, d: "Auftrag in wetter-app", t: "läuft", run: 1 });
    if (panel != "Hintergrund") toast2("Läuft im Hintergrund", "Ansehen", () => open2("Hintergrund"));
    await wait(9e3);
    if (j.run) {
      jobDone2(j, "9 Sek.");
      toast2("Fertig: " + t, "Ansehen", () => open2("Hintergrund"));
    }
  }
  const Z = (n, ab, ...l) => ({ n, ab, l });
  const DAT = {
    "wetter-app": {
      "src/diagramm/woche.ts": Z(148, 1, "export function wochenDiagramm(tage: Tag[], breite = 640) {", "  const max = Math.max(...tage.map((t) => t.max))", "  const min = Math.min(...tage.map((t) => t.min))", "  return svg(breite, 220, [linie(tage, max, min), achse(tage)])", "}"),
      "src/anzeige.css": Z(96, 1, ":root {", "  --balken: #1d5fbf;", "  --text: #17303a;", "}", "", "h1 {", "  font-size: 64px;", "  font-weight: 500;", "}"),
      "src/anzeige.ts": Z(112, 1, "import { stunden } from './zeit'", "import { ausschnitt } from './verlauf'", "", "export function zeichne(tag: string, zone: string) {", "  const liste = stunden(tag, zone)", "  const [ab] = ausschnitt(liste)", "  return ab.map(balken).join('')", "}"),
      "src/seite.ts": Z(58, 1, "import { zeichne } from './anzeige'", "", "const TAGE = ['2026-03-28', '2026-03-29', '2026-10-25']", "", "export function seite(tag = TAGE[0]) {", "  return kopf(TAGE, tag) + zeichne(tag, 'Europe/Berlin')", "}"),
      "src/verlauf.ts": Z(199, 86, "export function ausschnitt(liste: Stunde[]) {", "  const jetzt = Date.now()", "+  const i = liste.findIndex((h) => h.t > jetzt) - 1", "  const ab = liste.slice(Math.max(0, i))", "+  const letzte = ab[ab.length - 1]", "+  return [ab, letzte.uhr]", "}"),
      "src/zeit.ts": Z(154, 37, "export function stunden(tag: string, zone: string) {", "  const liste: Stunde[] = []", "+  const start = tagesAnfang(tag, zone)", "+  const ende = tagesEnde(tag, zone)", "+  for (let t = start; t < ende; t += STUNDE) {", "+    liste.push({ t, uhr: uhrzeit(t, zone) })", "+  }", "  return liste", "}"),
      "test/anzeige.test.ts": Z(140, 1, "import { expect, it } from 'vitest'", "import { zeichne } from '../src/anzeige'", "", "it('zeichnet einen Balken je Stunde', () => {", "  expect(zeichne('2026-03-12', 'Europe/Berlin')).toContain('00:00')", "})"),
      "test/diagramm.test.ts": Z(41, 1, "import { expect, it } from 'vitest'", "import { wochenDiagramm } from '../src/diagramm/woche'", "", "it('zeichnet sieben Tage', () => {", "  expect(wochenDiagramm(TAGE).match(/<circle/g)).toHaveLength(7)", "})"),
      "test/verlauf.test.ts": Z(122, 1, "import { expect, it } from 'vitest'", "import { ausschnitt } from '../src/verlauf'", "", "it('beginnt mit der laufenden Stunde', () => {", "  expect(ausschnitt(LISTE)[0][0].uhr).toBe('14:00')", "})"),
      "test/zeit.test.ts": Z(85, 1, "import { describe, expect, it } from 'vitest'", "import { stunden } from '../src/zeit'", "", "describe('Stundenverlauf', () => {", "+  it('zeigt am 29. März 23 Stunden', () => {", "+    const h = stunden('2026-03-29', 'Europe/Berlin')", "+    expect(h).toHaveLength(23)", "+    expect(h[2].uhr).toBe('03:00')", "+  })"),
      "FORGE.md": Z(9, 1, "# wetter-app", "", "Prüfen mit `npm test`, Vorschau mit `npm run dev`.", "", "## Gelernt", "", "- Der Wetterdienst ist nur ohne „api.“ vor dem Namen erreichbar.", "- Diagramme sind reines SVG, keine Bibliothek.", ""),
      "index.html": Z(12, 1, "<!doctype html>", '<html lang="de">', "  <head>", '    <meta charset="utf-8" />', "    <title>Wetter</title>", '    <link rel="stylesheet" href="/src/anzeige.css" />', "  </head>", "  <body>", '    <div id="app"></div>', '    <script type="module" src="/src/seite.ts"><\/script>', "  </body>", "</html>"),
      "package.json": Z(12, 1, "{", '  "name": "wetter-app",', '  "private": true,', '  "scripts": {', '    "dev": "vite",', '    "test": "vitest run"', "  },", '  "devDependencies": {', '    "vite": "8.1.0",', '    "vitest": "5.0.3"', "  }", "}")
    },
    notizen: { "src/liste.ts": Z(74, 1, "export function sortiere(n: Notiz[]) {", "  return [...n].sort((a, b) => b.zeit - a.zeit)", "}"), "src/suche.ts": Z(61, 1, "const glatt = (t: string) => t.normalize('NFC').toLowerCase()", "", "export const finde = (n: Notiz[], q: string) =>", "  n.filter((x) => glatt(x.text).includes(glatt(q)))"), "test/suche.test.ts": Z(33, 1, "it('findet Umlaute', () => {", "  expect(finde(NOTIZEN, 'Tür')).toHaveLength(1)", "})"), "package.json": Z(4, 1, "{", '  "name": "notizen",', '  "private": true', "}") }
  };
  Object.assign(DAT, { "design-system": { "farben.css": Z(38, 1, ":root {", "  --hinweis: #b7791f;", "  --hinweis-grund: #fdf3dc;", "  --fehler: #b93a31;", "  --ok: #2c7a4b;", "}"), "schrift.css": Z(21, 1, ":root {", "  --text: 16px/1.5 system-ui;", "}"), "bausteine/hinweis.css": Z(27, 1, ".hinweis {", "  color: var(--hinweis);", "  background: var(--hinweis-grund);", "  border-radius: 8px;", "}"), "bausteine/knopf.css": Z(44, 1, ".knopf {", "  min-height: 40px;", "}"), "README.md": Z(18, 1, "# design-system", "", "Farben, Schrift und Bausteine für alle Projekte.") }, "wetter-server": { "src/server.ts": Z(88, 1, "import { createServer } from 'node:http'", "", "createServer(antworte).listen(4000)"), "src/abruf.ts": Z(52, 1, "export async function hole(ort: Ort) {", "  return zwischenspeicher(ort, () => fetch(adresse(ort)))", "}"), "package.json": Z(5, 1, "{", '  "name": "wetter-server",', '  "private": true', "}") }, Vorlagen: { "README.vorlage.md": Z(12, 1, "# {name}", "", "{beschreibung}"), "tsconfig.vorlage.json": Z(9, 1, "{", '  "extends": "@tsconfig/strictest"', "}") } });
  const ZULETZT = [["design-system", ORT + "design-system"], ["wetter-server", ORT + "wetter-server"], ["wetter-app", ORT + "wetter-app"], ["notizen", ORT + "notizen"], ["Vorlagen", "D:\\Vorlagen"], ["Rechnungen", "D:\\Dokumente\\Rechnungen"]];
  const TOKTEXT = "Keine. Forge kennt nur den Pfad und schaut hinein, wenn es etwas braucht.";
  const gezogen = (e) => [...e.dataTransfer.items || []].map((x) => x.webkitGetAsEntry?.()).filter((x) => x?.isDirectory).map((x) => ({ n: x.name, p: ORT + x.name }));
  const ordDazu = (el0, hoch2) => {
    const b = el0.getBoundingClientRect();
    ordWahl2(b.left, hoch2 ? b.top - 8 : b.bottom + 6, hoch2, wurzeln(), dazu2);
  };
  let ordOn = false, ordWar = false, oq = "", oY = 0, neuP = null, liveF = null, wink = null;
  const offen = /* @__PURE__ */ new Set(["src"]);
  let neuO = [];
  const OP = "Ohne Projekt";
  const pro = () => view == "neu" ? proj.find((p) => p.n == (neuP || proj[0].n)) || proj[0] : chat(cur)?.p;
  const halter = () => {
    const p = pro();
    return !p ? null : p.n != OP ? p : view == "neu" ? { get o() {
      return neuO;
    }, set o(v) {
      neuO = v;
    } } : chat(cur).c;
  };
  const wurzeln = () => halter()?.o || [];
  const ordner = () => {
    const w = wurzeln(), p = pro();
    return w.length ? p.n == OP ? w[0].n : p.n : null;
  };
  const zeigN = (f) => f.replace("//", "/"), wurzelVon = (f) => f.includes("//") ? wurzeln().find((w) => w.n == f.split("//")[0]) : wurzeln()[0], datVon = (f) => (DAT[wurzelVon(f)?.n] || {})[f.split("//").at(-1)], vollPfad = (f) => (wurzelVon(f)?.p || "") + "\\" + f.split("//").at(-1).replace(/\//g, "\\");
  const oz = () => ordOn && !!panel;
  const geaendert = (p) => {
    const L = cur == 1 && view != "neu" ? D : cur == 2 && view != "neu" ? LOG2.at(-1).end2[1] : [];
    return L.find((x) => x[0] == p);
  };
  const kopier = (t) => navigator.clipboard?.writeText(t).then(() => toast2("Pfad kopiert"), () => toast2("Kopieren ging hier nicht"));
  const SELS = [["nav b", "Seitenname"], ["nav button", "Tag-Knopf"], ["h1", "Temperatur"], ["h2", "Überschrift"], ["p", "Hinweis"], [".h>div", "Stunde"], [".h", "Stundenverlauf"]];
  const openN = () => notes.filter((n) => n.st != "zu");
  const toastOff = () => $(".toast")?.remove();
  const ST = { offen: "Gemerkt, noch nicht gesendet", wartet: "Kommt als Nächstes dran", arbeitet: "Forge arbeitet daran", fertig: "Geändert. Passt es so?", zu: "Erledigt" };
  const pinVon = (n) => [...V.nl.querySelectorAll(".pin")].find((x) => x.getAttribute("aria-label").startsWith(`Notiz ${n.id}:`));
  const marke = (n) => {
    const e = n.sel && V.sh.querySelector(n.sel);
    return { sel: n.sel, n: n.n, r: { ...e && !n.n.startsWith("Bereich") ? rel2(e.getBoundingClientRect()) : n.r } };
  };
  let mit = null;
  async function run(text, opt) {
    if (live()) {
      runId++;
      busy = false;
      speed = 0;
      stage = -1;
      asking = null;
      extra.at(-1)?.classList?.remove("now");
      draw2(1);
      return;
    }
    if (asking) {
      return;
    }
    view = "chat";
    cur = 1;
    if (!opt) {
      extra = [];
      D[0][1] = 22;
      steps = 11;
      XH = XH.filter((x) => x.t != "Oktober-Test");
    }
    jobs = jobs.filter((j) => !j.chat);
    const id = ++runId;
    busy = true;
    stage = opt ? -1 : 0;
    stOpen = false;
    draw2();
    const S = $("#scroll");
    let stick = true, answer = "";
    S.onscroll = () => {
      stick = S.scrollHeight - S.scrollTop - S.clientHeight < 60;
    };
    const ok = () => id == runId, down = () => {
      if (stick && $("#c1")) S.scrollTop = S.scrollHeight;
    }, add = (n) => {
      $("#c1")?.append(n);
      extra.push(n);
      down();
      return n;
    }, swap = (a, b) => {
      const i = extra.indexOf(a);
      if (i >= 0) extra[i] = b;
      a.replaceWith(b);
      return b;
    };
    if (opt) add(opt.card);
    else {
      const me = el("div", "me");
      me.append(zitBlock(mit), text);
      mit = null;
      add(me);
    }
    const type = (node, t) => new Promise((res) => {
      let n = 0, last2 = performance.now(), shown = 0, m = 0;
      speed = 82;
      stat2();
      const cu = el("span", "cur");
      const f = (now) => {
        if (!ok()) {
          cu.remove();
          return res(false);
        }
        const dt = Math.min(50, now - last2);
        last2 = now;
        n = Math.min(t.length, n + dt * 0.27);
        const x = n | 0;
        if (x > shown) {
          node.append(t.slice(shown, x));
          shown = x;
          node.append(cu);
          down();
        }
        if (now - m > 450) {
          m = now;
          speed = 79 + Math.round(Math.random() * 6);
          stat2();
        }
        if (n < t.length) requestAnimationFrame(f);
        else {
          cu.remove();
          res(true);
        }
      };
      requestAnimationFrame(f);
    });
    for (const o of opt ? opt.seq : NEXT) {
      if (!ok()) {
        opt?.stop?.();
        return;
      }
      if (o.do) {
        o.do();
        continue;
      }
      if (o.merk) {
        const m = { id: ++memId, a: "Fakt", p: "wetter-app", n: 0, w: "gerade eben", c: 1, neu: 1, t: `Doppelte Stunde im Oktober heißt „${answer}“`, x: "So hast du es am 25. Oktober entschieden. Gilt für Anzeige und Tests." }, e = { s: ["mark", "Gemerkt", m.t, ""], v: ["mem", m.id] };
        let q = add(step2(e, 1));
        await wait(900);
        if (!ok()) return;
        M.unshift(m);
        swap(q, step2({ ...e, neu: 1 }));
        continue;
      }
      if (o.st != null) {
        stage = o.st;
        dock2();
      } else if (o.think) {
        steps++;
        const s = add(step2({ s: ["think", "Denkt nach", "", ""] }, 1)), d = add(el("div", "det"));
        if (!await type(d, o.think)) return;
        extra = extra.filter((x) => x != d);
        d.remove();
        swap(s, step2({ s: ["think", "Nachgedacht", "", o.t], d: o.think }));
      } else if (o.ask) {
        speed = 0;
        stat2();
        const s = add(step2({ s: ["ask", "Fragt dich", o.ask, ""] }, 1));
        answer = await new Promise((r) => {
          asking = { ...o, res: r };
          dock2();
          down();
        });
        asking = null;
        if (!ok()) return;
        steps++;
        swap(s, step2({ s: ["ask", "Gefragt", o.ask, answer], v: ["ask", { q: o.ask, o: o.o, a: answer }] }));
        dock2();
      } else if (o.say) {
        for (const q of o.say.replace("@@", answer).split("\n\n")) if (!await type(add(el("div", "p")), q)) return;
      } else if (o.s) {
        speed = 0;
        steps++;
        stat2();
        let s = add(step2(o, 1)), j = null, go;
        liveF = ["file", "pen"].includes(o.s[0]) ? o.s[2] : null;
        liveMark2();
        const fin = wait(o.wait), moved = new Promise((r) => go = r);
        if (o.bg) {
          const push = () => {
            j = job2({ n: "npm test", d: "Schritt aus „" + chat(1).c.t + "“", t: "läuft", run: 1 });
            s = swap(s, step2({ s: ["bg", "Läuft im Hintergrund", "npm test", ""], m: 1, v: ["kv", { list: [["Befehl", "npm test", 1], ["Stand", "Läuft weiter, Forge arbeitet schon am Nächsten"], ["Wo", "Seitenfenster, Reiter Hintergrund"]] }] }));
            toast2("npm test läuft im Hintergrund weiter", "Ansehen", () => open2("Hintergrund"));
            go();
          };
          liveStep2(s, o.lines, push, ok);
        }
        await Promise.race([fin, moved]);
        if (!ok()) return;
        liveF = null;
        liveMark2();
        const end = () => {
          s = swap(s, step2({ ...o, s: o.done || o.s, neu: 1 }));
          if (j) jobDone2(j, "5 Sek.");
        };
        if (j) fin.then(() => ok() && end());
        else end();
        if (o.plus) {
          D[0][1] = 38;
          XH.push({ t: "Oktober-Test", v: 1, m: [...mods] });
          top2();
          side2();
          if (panel == "Änderungen") pan2();
        }
      } else add(o.end2 === 1 ? endRow2("14 Sek.", [["test/zeit.test.ts", 16, 0]], 50) : endRow2(...o.end2));
    }
    if (ok()) {
      const was = live();
      busy = false;
      speed = 0;
      stage = -1;
      const j = jobs.find((x) => x.chat);
      setTimeout(nextNote2, 350);
      if (j) {
        jobDone2(j, "14 Sek.");
        toast2("Fertig: " + chat(1).c.t, "Ansehen", () => {
          cur = 1;
          view = "chat";
          draw2();
        });
      }
      side2();
      top2();
      stat2();
      dock2();
      if (was) down();
    }
  }
  $("#dl").onclick = (e) => {
    e.stopPropagation();
    if (innerWidth > 820) $("#app").classList.toggle("slim");
    else $("#side").classList.toggle("open");
    doors2();
  };
  $("#dr").onclick = (e) => {
    e.stopPropagation();
    open2(panel || last, 1);
  };
  addEventListener("keydown", (e) => {
    if (e.key == "Escape" && aiming) aimOn2(false);
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() == "c") {
      e.preventDefault();
      if (panel != "Vorschau") open2("Vorschau");
      aimOn2(!aiming);
      return;
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() == "e") {
      e.preventDefault();
      if (view != "set" && ordner()) ord2(!oz());
      return;
    }
    if (e.ctrlKey && !e.altKey && (e.key == "b" || e.key == "j")) {
      e.preventDefault();
      $(e.key == "b" ? "#dl" : "#dr").click();
    }
  });
  $("#neu").innerHTML = ic("plus") + '<span>Neuer Chat</span><span class="k">Strg N</span>';
  $("#lupe").innerHTML = ic("search");
  $("#lupe").style.display = "flex";
  $("#einst").innerHTML = ic("gear") + "<span>Einstellungen</span>";
  $("#mem").innerHTML = ic("mark") + "<span>Gedächtnis</span>";
  $("#mem").onclick = () => {
    view = "mem";
    $("#side").classList.remove("open");
    doors2();
    draw2();
  };
  $("#plus").innerHTML = ic("plus");
  const lab = () => {
    $("#mode").innerHTML = `<span>${mode}</span>` + ic("down");
    $("#model").innerHTML = `<span>Qwen4 35B</span><span class="dim">${effort}</span>` + ic("down");
  };
  lab();
  $("#neu").onclick = () => {
    if (!hierNeu) neuP = OP;
    hierNeu = 0;
    view = "neu";
    panel = null;
    pan2();
    $("#side").classList.remove("open");
    doors2();
    draw2();
    $("#txt").focus();
  };
  $("#einst").onclick = () => {
    view = "set";
    $("#side").classList.remove("open");
    doors2();
    draw2();
  };
  $("#suche").oninput = side2;
  const at = (b, items) => {
    const r = b.getBoundingClientRect();
    menu2(r.left, r.top - 6, items, 1);
  };
  $("#mode").onclick = (e) => {
    e.stopPropagation();
    at($("#mode"), [["Auto", "Arbeitet selbstständig, fragt nur bei Riskantem"], ["Nachfragen", "Fragt vor jeder Änderung"], ["Plan", "Liest und plant, ändert nichts"]].map(([t, s]) => ["", t, "", () => {
      mode = t;
      lab();
    }, t == mode, s]));
  };
  $("#model").onclick = (e) => {
    e.stopPropagation();
    at($("#model"), [{ h: "Modell" }, ["", "Qwen4 35B", "", () => {
    }, 1], ["", "Qwen3.8 27B", "", no], 0, { h: "Nachdenken" }, ...["Aus", "Mittel", "Hoch", "Sehr hoch"].map((t) => ["", t, "", () => {
      effort = t;
      lab();
    }, t == effort])]);
  };
  let fh = null, klein = false;
  $("#fk").onclick = (e) => {
    e.stopPropagation();
    klein = !klein;
    feld2(1);
    if (!klein) $("#txt").focus();
  };
  $("#txt").onfocus = $("#txt").onclick = () => {
    if (klein) {
      klein = false;
      feld2(1);
    }
  };
  $(".box").prepend(griff2({ name: "Textfeld", hoch: 1, ist: () => $("#txt").offsetHeight, min: 24, max: () => innerHeight * 0.7, zu: 12, los: () => {
    klein = false;
    $("#txt").style.transition = "";
  }, setze: (h) => {
    fh = h;
    klein = false;
    feld2();
  }, norm: () => {
    fh = null;
    klein = false;
    feld2(1);
  }, schliess: () => {
    fh = null;
    klein = true;
    feld2(1);
  }, aus: $(".box") }));
  const take = () => {
    const x = $("#txt"), t = x.value.trim();
    x.value = "";
    fh = null;
    klein = false;
    feld2(1);
    return t;
  };
  $("#plus").onclick = (e) => {
    e.stopPropagation();
    at($("#plus"), [["clip", "Dateien oder Fotos hinzufügen", "Strg U", no], ["foldplus", "Ordner hinzufügen", "", () => ordDazu($("#plus"), 1)], ["file", "Datei aus dem Ordner", "@", () => pick2()], ["term", "Befehle", "/", () => {
      $("#txt").value += "/";
      $("#txt").focus();
    }], 0, ["bg", "Im Hintergrund starten", "Strg Enter", () => bgStart(take() || "Abhängigkeiten aktualisieren")]]);
  };
  let zt = 0;
  const zitNeu = () => {
    zitKarten($("#zit"), { ic, neu: zitNeu, hin: (z) => ZP.auf(z) });
    feld2(1);
  };
  const ZP = zitPC({ raum: $("#scroll"), ebene: document.body, ic, dateien: () => ["src/zeit.ts", "src/verlauf.ts", "src/anzeige.ts", "test/zeit.test.ts", "test/verlauf.test.ts", "index.html", "package.json", "vite.config.ts"], fertig: () => {
    zitNeu();
    $("#txt").focus();
  } });
  const send = () => {
    const t = take(), zz = live() && !asking || asking ? [] : zitNehmen();
    if (zz.length) zitNeu();
    if (live() && !asking) return run();
    if (asking && view == "chat" && cur == 1) {
      if (t) asking.res(t);
      return;
    }
    if (view == "neu" || cur != 1) {
      if (!t && !zz.length) return;
      const c = { id: ++ids, t: "Neuer Chat", q: t, z: zz, w: "jetzt" };
      if (view == "neu" && neuP == OP && neuO.length) {
        c.o = neuO;
        neuO = [];
      }
      const zp = view == "neu" && proj.find((p) => p.n == neuP) || proj[0];
      zp.c.unshift(c);
      zp.z = ++zt;
      zp.zu = 0;
      cur = c.id;
      view = "chat";
      gleiten($("#list"), () => draw2());
      $("#list").scrollTop = 0;
      setTimeout(() => benenne2(c), 1500);
      return;
    }
    mit = zz;
    run(t || (zz.length ? "" : "Deck bitte auch den Oktober ab."));
  };
  $("#go").onclick = () => {
    if (live()) {
      asking = null;
      run();
    } else send();
  };
  $("#play").onclick = () => {
    show2("neu");
    if (busy) {
      runId++;
      busy = false;
      asking = null;
    }
    run("Deck bitte auch den Oktober ab.");
  };
  $("#txt").onkeydown = (e) => {
    if (e.key == "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.ctrlKey) {
        const t = take();
        if (t) bgStart(t);
      } else if (!live() || asking) send();
    }
  };
  $("#txt").oninput = (e) => {
    if (e.data == "@" && /(^|\s)@$/.test(e.target.value) && ordner()) pick2(1);
    klein = false;
    feld2(2);
  };
  addEventListener("click", (e) => {
    if (pop && !pop.contains(e.target)) close2();
    if (!e.target.closest(".side,.hd") && $("#side").classList.contains("open")) {
      $("#side").classList.remove("open");
      doors2();
    }
  });
  addEventListener("keydown", (e) => {
    if (e.key == "Escape") close2();
    if (pop && (e.key == "ArrowDown" || e.key == "ArrowUp")) {
      const b = [...pop.querySelectorAll("button")].filter((x) => !x.closest(".fold:not(.auf)")), i = b.indexOf(document.activeElement);
      e.preventDefault();
      b[(i + (e.key == "ArrowDown" ? 1 : -1) + b.length) % b.length]?.focus();
    }
  });
  addEventListener("resize", () => {
    close2();
    doors2();
    feld2();
    if (oz()) {
      const { w, over } = weit2();
      $("#pan").style.setProperty("--pw", w + "px");
      $("#pan .ord").classList.toggle("over", !!over);
    }
  });
  document.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => show2(b.dataset.view));
  let ak = "glut";
  try {
    ak = localStorage.getItem("fa") || ak;
  } catch {
  }
  const AK = [["glut", "Glut", "#e8693c"], ["patina", "Patina", "#3fae9c"], ["stahl", "Stahl", "#6a97dc"]];
  {
    const X = $(".box"), hat = (e) => [...e.dataTransfer.types].some((t) => t == "text/forge-datei" || t == "Files");
    X.addEventListener("dragover", (e) => {
      if (hat(e)) {
        e.preventDefault();
        X.classList.add("drop");
      }
    });
    X.addEventListener("dragleave", () => X.classList.remove("drop"));
    X.addEventListener("drop", (e) => {
      X.classList.remove("drop");
      if (hat(e)) {
        e.preventDefault();
        const f = e.dataTransfer.getData("text/forge-datei"), o = gezogen(e);
        if (f) einf2(f);
        else if (o.length) dazu2(o);
        else no();
      }
    });
  }
  {
    const A = $("#app"), S = $("#side"), setze = (x) => {
      sw = x;
      A.style.setProperty("--sw", x + "px");
      try {
        localStorage.setItem("sw", x);
      } catch {
      }
    };
    if (sw != 252) A.style.setProperty("--sw", sw + "px");
    S.append(griff2({ name: "Chats", ist: () => S.offsetWidth, min: 200, max: () => Math.min(460, innerWidth - (innerWidth > 1180 && panel ? $("#pan").offsetWidth : 0) - 340), zu: 130, los: (v) => A.classList.toggle("zieht", !!v), setze, norm: () => setze(252), schliess: () => {
      setze(252);
      $("#dl").click();
    }, aus: S }));
  }
  setAk2(ak);
  if (innerWidth > 1180) panel = "Vorschau";
  draw2();
  pan2();
  doors2();
  let low = true, hoch = 0, oben = 0;
  const SC = $("#scroll");
  SC.addEventListener("scroll", () => {
    if (SC.clientHeight != hoch) return;
    oben = SC.scrollTop;
    low = SC.scrollHeight - SC.scrollTop - SC.clientHeight < 60;
  }, { passive: true });
  const halt = new ResizeObserver(() => {
    const h = SC.clientHeight, d = hoch ? hoch - h : 0;
    hoch = h;
    if (view != "chat") return;
    if (low) SC.scrollTop = 1e6;
    else if (d) {
      SC.scrollTop = oben + d;
      oben = SC.scrollTop;
    }
  });
  halt.observe(SC);
}
