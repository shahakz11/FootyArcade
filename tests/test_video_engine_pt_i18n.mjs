import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeLang,
  cleanOutroUrl,
  getOutroCta,
  formatOutroCtaLabel,
  getPlayerPosition,
  formatPlayerAge,
  getRoundLabel,
  getDecisionMargin,
  getDecisionCriterion,
} from "../video_engine/src/types.ts";

test("normalizeLang maps en, es, pt, and pt-BR variants", () => {
  assert.equal(normalizeLang("pt"), "pt");
  assert.equal(normalizeLang("pt-BR"), "pt");
  assert.equal(normalizeLang("PT_BR"), "pt");
  assert.equal(normalizeLang("es"), "es");
  assert.equal(normalizeLang("es-ES"), "es");
  assert.equal(normalizeLang("en"), "en");
  assert.equal(normalizeLang(undefined), "en");
});

test("Portuguese outro CTA, cleanOutroUrl, and localized labels", () => {
  assert.equal(cleanOutroUrl(undefined, "pt"), "playmaker.best/pt");
  assert.equal(cleanOutroUrl(undefined, "pt-BR"), "playmaker.best/pt");
  assert.equal(formatOutroCtaLabel(undefined, "pt"), "JOGUE EM PLAYMAKER.BEST/PT");
  assert.equal(formatOutroCtaLabel(undefined, "es"), "JUEGA EN PLAYMAKER.BEST/ES");
  assert.equal(formatOutroCtaLabel(undefined, "en"), "PLAY ON PLAYMAKER.BEST");

  const ptOutro = getOutroCta({ lang: "pt" });
  assert.equal(ptOutro.headline, "QUEM VENCE ESTE DUELO H2H?");
  assert.equal(ptOutro.url, "https://playmaker.best/pt");

  const ptLegacyFallback = getOutroCta({
    lang: "pt-BR",
    outro_cta: {
      headline: "WHO TAKES THIS H2H CLASH?",
      subheadline: "Drop your controversial pick in the comments 👇",
      url: "https://playmaker.best",
      badge_label: "PLAYMAKER",
    },
  });
  assert.equal(ptLegacyFallback.headline, "QUEM VENCE ESTE DUELO H2H?");
  assert.equal(ptLegacyFallback.url, "https://playmaker.best/pt");

  assert.equal(getPlayerPosition({ position: "Goalkeeper" }, "pt"), "Goleiro");
  assert.equal(getPlayerPosition({ position: "Centre-Forward" }, "pt"), "Centroavante");
  assert.equal(getPlayerPosition({ position: "" }, "pt"), "Jogador");
  assert.equal(formatPlayerAge(27, "pt"), "27 anos");
  assert.equal(
    getRoundLabel({ round_label: "GOALKEEPER BATTLE • HIDDEN PUZZLE STARTER" }, "pt"),
    "DUELO DE GOLEIROS • TITULAR OCULTO"
  );
  assert.equal(
    getDecisionMargin({ stat_margin: "+€20M peak value" }, "pt"),
    "+€20M valor máximo"
  );
  assert.equal(
    getDecisionMargin({ stat_margin: "+12 career apps" }, "pt"),
    "+12 jogos"
  );
  assert.equal(
    getDecisionCriterion({ criterion: "Career Peak Market Value" }, "pt"),
    "Valor Máximo de Mercado"
  );
  assert.equal(
    getDecisionCriterion({ criterion: "Career Goals + Assists" }, "pt"),
    "Gols + Assistências"
  );
});
