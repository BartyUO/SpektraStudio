/* Spektra – IR korelační tabulka: typické polohy pásů (cm⁻¹). Orientační, přiřazení je vždy nutné ověřit. */
(function () {
  'use strict';
  const SS = window.SS;
  // [od, do, skupina, poznámka]
  const T = [
    [3700, 3610, 'O–H volné', 'alkoholy, fenoly; ostré; také Mg/Al–OH v jílových minerálech'],
    [3550, 3200, 'O–H vázané (H-můstky)', 'alkoholy, voda, hydráty; široký pás'],
    [3500, 3300, 'N–H valenční', 'aminy, amidy (primární: dublet)'],
    [3300, 2500, 'O–H karboxylových kyselin', 'velmi široký, překrývá C–H'],
    [3320, 3260, '≡C–H valenční', 'terminální alkyny; ostrý'],
    [3100, 3000, '=C–H valenční', 'aromáty, alkeny'],
    [2990, 2850, 'C–H alifatické valenční', 'CH₃ ~2960/2870, CH₂ ~2925/2855'],
    [2830, 2695, 'C–H aldehydu', 'Fermiho dublet ~2820 a ~2720'],
    [2600, 2550, 'S–H valenční', 'thioly; slabý'],
    [2400, 2280, 'CO₂ (atmosférický)', 'artefakt pozadí, dublet ~2360/2340'],
    [2260, 2220, 'C≡N valenční', 'nitrily'],
    [2260, 2100, 'C≡C valenční', 'alkyny; slabý'],
    [2200, 1900, 'diamant ATR / kombinační pásy', 'absorpce diamantového krystalu ATR'],
    [1850, 1740, 'C=O anhydridy', 'dva pásy (~1820 a ~1760)'],
    [1815, 1785, 'C=O acylhalogenidy', ''],
    [1780, 1760, 'C=O laktony, vinylestery', ''],
    [1750, 1735, 'C=O estery', 'alifatické estery'],
    [1740, 1720, 'C=O aldehydy', ''],
    [1725, 1700, 'C=O kyseliny, ketony', 'karboxylové kyseliny (dimer), ketony ~1715'],
    [1700, 1680, 'C=O konjugované', 'aromatické ketony, kyseliny'],
    [1690, 1630, 'C=O amidy (amid I)', 'proteiny ~1650'],
    [1680, 1620, 'C=C valenční', 'alkeny'],
    [1650, 1630, 'H–O–H deformační', 'voda, hydráty'],
    [1650, 1580, 'N–H deformační', 'primární aminy'],
    [1610, 1580, 'C=C aromatický skelet', ''],
    [1610, 1550, 'COO⁻ asymetrické', 'karboxyláty (soli)'],
    [1570, 1515, 'amid II', 'N–H def. + C–N'],
    [1550, 1490, 'NO₂ asymetrické', 'nitrosloučeniny'],
    [1520, 1470, 'C=C aromatický skelet', ''],
    [1470, 1450, 'CH₂ / CH₃ deformační', 'nůžková / asymetrická'],
    [1450, 1400, 'CO₃²⁻ asymetrické', 'uhličitany (široký, ~1420)'],
    [1440, 1395, 'O–H def. / COO⁻ symetrické', 'kyseliny, karboxyláty'],
    [1390, 1370, 'CH₃ deformační symetrická', 'izopropyl/terc-butyl: dublet'],
    [1385, 1380, 'NO₃⁻', 'dusičnany (ostrý)'],
    [1360, 1290, 'NO₂ symetrické', 'nitrosloučeniny'],
    [1350, 1300, 'S=O asymetrické', 'sulfony, sulfonamidy'],
    [1340, 1250, 'C–N aromatické aminy', ''],
    [1300, 1250, 'P=O', 'fosfáty, fosfonáty'],
    [1280, 1200, 'C–O aryletherů / esterů', 'C–O–C asym.'],
    [1260, 1240, 'Si–CH₃', 'silikony (ostrý ~1260)'],
    [1250, 1020, 'C–N alifatické aminy', ''],
    [1210, 1150, 'C–O esterů', ''],
    [1200, 1140, 'S=O symetrické', 'sulfony, sulfonáty'],
    [1150, 1070, 'C–O–C ethery', 'alifatické ethery'],
    [1130, 1080, 'SO₄²⁻', 'sulfáty (silný ~1100)'],
    [1100, 1000, 'Si–O–Si / Si–O', 'silikáty, sklo, silikony'],
    [1100, 950, 'PO₄³⁻', 'fosfáty (apatit ~1030)'],
    [1075, 1000, 'C–O alkoholů', 'primární ~1050, sekundární ~1100'],
    [1000, 910, '=C–H mimorovinné', 'vinyl ~990 a ~910'],
    [970, 960, 'trans-CH=CH', ''],
    [950, 900, 'O–H mimorovinné', 'kyseliny (široký)'],
    [890, 860, 'CO₃²⁻ mimorovinné', 'uhličitany (ostrý ~875)'],
    [900, 675, 'C–H aromatické mimorovinné', 'typ substituce benzenu'],
    [850, 550, 'C–Cl', ''],
    [820, 780, 'Si–O–Si symetrické', 'křemen dublet ~800/780'],
    [730, 715, 'CH₂ kývavé (rocking)', '(CH₂)ₙ, n ≥ 4; PE dublet ~730/720'],
    [715, 690, 'C–H mimorovinné monosubst. aromátu', 'spolu s ~750'],
    [690, 515, 'C–Br', ''],
    [680, 600, 'SO₄²⁻ deformační', 'sulfáty (~620)'],
    [620, 400, 'M–O (kovy–kyslík)', 'oxidy kovů, Fe–O ~550, Ti–O, Al–O'],
    [610, 540, 'PO₄³⁻ deformační', 'fosfáty (dublet ~600/560)'],
    [480, 440, 'Si–O–Si deformační', 'silikáty'],
  ];
  /** Možná přiřazení pásu v poloze x (cm⁻¹), nejužší rozsahy první. */
  SS.irAssign = (x, max = 3) => {
    const hits = [];
    for (const [a, b, g, n] of T) {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const tol = Math.max(5, (hi - lo) * 0.05);
      if (x >= lo - tol && x <= hi + tol) hits.push({ group: g, note: n, lo, hi, width: hi - lo, inside: x >= lo && x <= hi });
    }
    hits.sort((p, q) => (q.inside - p.inside) || (p.width - q.width));
    return hits.slice(0, max);
  };
  SS.irTable = T;
})();
