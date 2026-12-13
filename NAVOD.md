# Spektra – zpracování spekter (IR, Raman, UV-Vis, fluorescence…)

**Spuštění:** dvojklikem otevřete `index.html` v Chrome, Edge nebo Firefoxu.
Nic se neinstaluje a internet není potřeba. Data neopouštějí počítač.
Kolegům stačí poslat celou složku `spektra` (např. zazipovanou).

## Kde co najdu
- **Menu nahoře** (Soubor · Úpravy · Zobrazit · Zpracování · Analýza · Graf · Nápověda) obsahuje všechny funkce i s klávesovými zkratkami. Položky s „…“ otevřou panel s nastavením vpravo, ostatní se provedou hned.
- **Ctrl+K** – hledání funkce: napište, co chcete udělat („odečíst“, „nm“, „baseline“, „export“, „ramena“), Enter ji spustí.
- **Pravé tlačítko** v grafu (popsat pík, fit nebo integrace výřezu, vystřihnout oblast, zoom, vzhled, kopírovat obrázek) a na spektru v seznamu (přejmenovat, barva, odečíst od jiného spektra, export, informace, odstranit).
- **Graf → Předvolby vzhledu**: obrazovka, článek 1 sloupec (8,5 cm), 2 sloupce (17 cm), diplomka (Times), prezentace.
- **Analýza → IR korelační tabulka** s hledáním podle skupiny i vlnočtu.

## Vyplnit oblast šumem (ATR diamant 1900–2400 apod.)
Kromě vystřižení (mezera) a přemostění (přímka) lze oblast nahradit „prázdným“ spektrem: přímkou mezi okraji a šumem, který odpovídá zbytku spektra.
1. **Vzor prázdného místa**: Alt+tažení přes místo, kde nic není (jen baseline a šum), a v liště zvolte **Vzor šumu**. Případně *Zpracování → Rozsah → ↔ vybrat vzor tažením*. Vzor se v grafu ukáže zeleně.
2. **Oblast**: Alt+tažení přes 1900–2400 → **Šum**, nebo *Zpracování → Oblast → Nahradit ATR 1900–2400 cm⁻¹ šumem*. Náhled je vidět červeně.

Ze vzoru se odstraní sklon i pomalé zakřivení a zbylý šum se do oblasti skládá po úsecích. Sedí tak velikost i „zrnitost“ šumu. Bez vzoru se použije bílý šum o velikosti odhadnuté z celého spektra. Funguje i na už vystřiženou mezeru (body se doplní). Výplň je krok receptu: dá se vypnout, smazat nebo přehrát makrem na dalších spektrech, a pokaždé dá stejný šum.

> Pozor: vyplněná oblast neobsahuje naměřená data. Pro publikaci nebo předání dat je poctivější uvést, že oblast byla nahrazena (název kroku zůstává v historii spektra).

## Adaptivní baseline (hrubost) a offset
- **Adaptivní – hrubost (minimum + průměr)** v *Zpracování → Korekce baseline*: baseline vznikne klouzavým minimem a klouzavým průměrem se stejným oknem. Jeden průchod, bez fitování; hodí se na široké pozadí (fluorescence u Ramanu, prohnutá IR baseline) a nechá píky na pokoji.
  - **Hrubost** je šířka okna: v **% spektra** (výchozí, obvykle 15–20), v bodech nebo v jednotkách x. Pod polem vidíte, kolik bodů a kolik cm⁻¹/nm to je. Menší hrubost = baseline těsněji u spodku spektra; když „ukusuje“ široké pásy, hrubost zvyšte.
  - **Posun baseline** ji posune nahoru (+) nebo dolů (−).
  - Náhled se mění při tažení posuvníku. Hrubost jde dodatečně změnit dvojklikem na krok v liště receptu.
- **Offset – nula v oblasti**: *Zpracování → Baseline → Offset* a tažením označte oblast bez píků; průměr y v ní se odečte od vybraných spekter. Totéž přes Alt+tažení → „Nula zde“.

## Recept: úpravy, které jdou vrátit kdykoli
Pod grafem je **lišta receptu**: všechny kroky zpracování aktivního spektra (převod jednotek, vystřižení, baseline, vyhlazení…).
- **Najeďte myší** na krok: v grafu se šedě čárkovaně ukáže, jak spektrum vypadalo před ním. Na „původní“ uvidíte surová data.
- **Klik** krok vypne nebo zapne, **dvojklik** otevře jeho parametry (třeba λ baseline nebo okno vyhlazení), **×** ho odstraní, **tažením** změníte pořadí.
- Spektrum se pokaždé přepočítá z původních dat, takže nic nevratně neztratíte.
- Podržením klávesy **V** porovnáte aktuální stav s původními daty.
- Tlačítkem „▶ na vybraná“ použijete stejný recept na další spektra, „💾 makro“ ho uloží na příště.

## Označ úsek → vyber akci
Táhněte v grafu se stisknutým **Alt**. Úsek se zvýrazní a u kurzoru se objeví lišta s akcemi: vystřihnout, přemostit, oříznout, normalizovat, najít píky jen v úseku, integrovat, automatický fit, použít jako pás pro kalibraci/kinetiku, přiblížit. Totéž pro aktuální výřez najdete v *Zpracování → Oblast → Akce pro aktuální výřez*.

## Série: kalibrace (Lambert–Beer) a kinetika
1. V seznamu vyberte spektra série (Ctrl+klik, Shift+klik nebo Ctrl+A) a otevřete záložku **Série** (nebo *Analýza → Série spekter*).
2. Zvolte veličinu: výška píku nad spojnicí okrajů (doporučeno), maximum, plocha pásu, nebo hodnota v bodě. Pás nastavíte tlačítkem **⌖ nejsilnější pík ve výřezu**, tažením v grafu, nebo ručně.
3. **Kalibrace**: koncentrace standardů zapište do tabulky nebo použijte **Čísla z názvů** („std 0,5 mM“ → 0,5). Spektra bez koncentrace jsou neznámé vzorky a dopočítají se i s 95% intervalem. Výsledek: rovnice přímky s chybami, R², s_y, LOD/LOQ, molární absorpční koeficient ε (zadejte dráhu kyvety).
4. **Kinetika**: časy z názvů nebo **Čas z doby měření** (uložen v OMNIC SPA). Modely 0., 1. a 2. řádu; výsledkem je rychlostní konstanta s chybou a poločas.
5. Tabulku zkopírujete do Excelu, uložíte jako CSV a graf jako PNG.

## Makra a dávkové zpracování
Každá úprava spektra (vystřižení, baseline, vyhlazení, převod jednotek, normalizace, hledání píků…) se zapisuje jako krok. V *Zpracování → Makra a dávky* můžete:
- zobrazit zaznamenané kroky aktivního spektra,
- **zopakovat je na vybraných spektrech** (stejné zpracování celé série jedním klikem),
- uložit je jako **makro** a příště ho spustit znovu,
- **dávkově** otevřít mnoho souborů a rovnou je zpracovat makrem; pak je uložit jako CSV (každé zvlášť nebo vše v jednom) nebo jako projekt,
- makra exportovat do souboru a poslat kolegům.

## Asistent ✨
Po načtení spektra se otevře záložka **Asistent**. Ta spektrum zkontroluje a ke každému nálezu nabídne tlačítko s konkrétním krokem:
- oblast diamantového ATR krystalu, atmosférický CO₂ a vodní pára,
- převod %T → A, saturace (A > 2,5), zašuměné okraje,
- šikmá baseline (nejdřív ukáže návrh), šum a doporučené vyhlazení,
- ostré špičky (kosmické paprsky u Ramanu, čáry D₂ lampy 486/656 nm u UV-Vis) s nabídkou odstranění,
- píky a ramena (sh) s nabídkou automatického fitu,
- u IR hlavní pásy s možným přiřazením podle korelační tabulky (orientačně, nutno ověřit).

Tlačítko **Provést doporučené** udělá bezpečné kroky najednou. Každý krok jde vrátit Ctrl+Z.

## Hledání píků
Záložka **Píky**: zvolte **citlivost** (nízká / střední / vysoká) a **Najít**. Píky se posuzují podle výšky nad místním šumem (S/N), takže se najdou i slabé pásy vedle silných.
**Ramena** (skryté pásy na boku silnějšího, bez vlastního vrcholu) se hledají ve 2. derivaci a v grafu jsou označena „sh“. Ostré artefakty (kosmické paprsky, čáry lampy) se za píky nepovažují.
Popisek smažete pravým tlačítkem, nový přidáte kliknutím s nástrojem **Píky**.

**Hladina (práh)** – aby se neznačkoval šum: pík se vezme, jen když je aspoň zadané % nejvyššího píku nad **základní linií**. Ta se dopočítá automaticky, takže hladina funguje i na neopraveném spektru.
- Prázdné pole = **auto**: práh = 6× odhadnutý šum (typicky 1–5 %).
- V grafu je hladina oranžová čárkovaná čára, která sleduje základní linii. **Chytněte ji myší a táhněte** nahoru/dolů – po puštění se píky přepočítají. Totéž posuvníkem v panelu.
- Opakované hledání nahradí předchozí krok v receptu, takže se recept nezahlcuje.

## Automatický fit – co hlídá
Automatický fit (✨ ve Fit, nebo Alt+tažení → Fit) se drží dat, ne vašich kliknutí: vámi umístěné píky jsou jen výchozí odhad (pevně zamknout polohu lze u konkrétního píku v tabulce fitu). Sám:
- **najde píky** (včetně ramen) a podle statistiky (BIC) **přidává** chybějící ze struktury v reziduu a **ubírá** neprůkazné;
- **zvolí pozadí**: přímka, parabola, nebo jeden **široký pás** pod ostatními (např. O–H pod C–H) – podle toho, co data lépe vysvětluje. Prohnuté pozadí tak nedolepuje falešné široké píky;
- **hlídá boule**: každý pík smí ujet jen asi o 2 své šířky od místa nálezu a zúžit/rozšířit se 0,2–4×; pík, který se i tak rozplizne přes oblast (širší než 45 % oblasti nebo 5× širší než ostatní), odebere a fit zopakuje, případně ho zúží;
- nepřidává nové píky na samý okraj oblasti (tam bývá pozadí nebo useknutý pás).

Fitujte v **absorbanci** – v %T mají pásy zkreslený tvar a fit by přidával falešné boční píky (program na to upozorní). Zápis „co fit udělal“ je ve stavovém řádku po dokončení.

## Struktura molekuly a přiřazení píků
**Analýza → Struktura molekuly → Vložit strukturu…** otevře editor (OpenChemLib): strukturu lze nakreslit, vložit jako SMILES (i ze schránky) nebo načíst ze souboru MOL/SDF. Ukazuje se vzorec a molární hmotnost.
- **Značky u atomů**: v náhledu vpravo klikněte na atom a zvolte α, β, γ, δ, *, ′… nebo napište vlastní. Volitelně **čísla atomů**, rámeček.
- **V grafu**: strukturu táhněte myší, velikost měňte za modrý roh vpravo dole, dvojklik = úprava, pravé tlačítko = volby (kopírovat SMILES, uložit MOL, odstranit). Je součástí exportu PNG/SVG/PDF a ukládá se v projektu.
- **Přiřazení píku k atomům**: v tabulce píků klikněte na „⚛ přiřadit“ (nebo pravé tlačítko u píku v grafu → Přiřadit). Klikněte na atomy, kterých se vibrace týká, a napište popis (nabídnou se návrhy z IR korelační tabulky). Popis se připíše k číslu píku, atomy se ve struktuře zakroužkují a vede k nim čárkovaná spojnice (lze vypnout). Najetí myší na pík spojnici zvýrazní.
- Přiřazení i popis přežijí nové hledání píků (převezmou se k píku na stejném místě) a jsou v exportu tabulky píků.

## Co umí
- **Načtení:**
  - CSV / TXT / DAT / DPT / PRN: oddělovač a desetinná čárka se rozpoznají automaticky. Zvládne kódování UTF-8, UTF-16 a Windows-1250, hlavičky, metadata, více sloupců Y, dvojice X,Y (Cary) i sloupec s chybou (Std.Dev.).
  - JCAMP-DX (i komprimovaný), Thermo OMNIC SPA (Nicolet), Thermo/Galactic SPC, Bruker OPUS, Excel XLSX a vložení ze schránky (Ctrl+V).
- **Baseline:**
  - ruční body: klikání do grafu, proložení PCHIP, spline nebo lomenou čarou, s automatickým návrhem bodů,
  - automatické metody ALS, arPLS, rubberband, iterativní polynom a rolling ball,
  - pro %T s dělením, aby baseline byla na 100 %.
- **Úpravy:**
  - vyhlazení (Savitzky–Golay, průměr, Gauss, medián), normalizace (8 způsobů), 1. a 2. derivace,
  - aritmetika a interaktivní odečítání spekter s posuvníkem, průměr se směrodatnou odchylkou,
  - převody A ↔ %T, Kubelka–Munk, cm⁻¹ ↔ nm ↔ µm ↔ eV a Ramanův posun,
  - vystřižení oblasti s mezerou v křivce (např. absorpce diamantového ATR 1900–2400 cm⁻¹; oblast se vybere tažením v grafu nebo předvolbou), přemostění přímkou (CO₂), oříznutí, posuny a převzorkování.
- **Píky:** automatické hledání (prominence, FWHM), ruční popisky klikem, tabulka do Excelu.
- **Fit:**
  - nástroj Fit: tažením v grafu vyberete oblast a píky se v ní rovnou navrhnou, pak ▶ Fitovat,
  - **✨ Automaticky**: počet píků i profil určí program sám (statistické kritérium BIC),
  - více píků najednou (Gauss, Lorentz, pseudo-Voigt, pravý Voigt) s pozadím,
  - zamykání parametrů a sdílená šířka,
  - vážení podle σ.
  - Výsledek obsahuje chyby parametrů, 95% intervaly, plochy, R², χ², AIC/BIC a rezidua.
- **Integrace:** tažením v grafu, s lineární nebo nulovou baseline.
- **Výstup:**
  - PNG se zadaným DPI, SVG (vektor) a PDF,
  - velikost v cm a písmo v pt odpovídají skutečné velikosti v dokumentu,
  - export dat do CSV a JCAMP-DX,
  - uložení celé práce jako projekt (`.spektra.json`).
- Všechny úpravy lze vrátit (Ctrl+Z) a historie úprav je v záložce Info.

## Pohodlí
- **Panely** vlevo a vpravo jdou roztáhnout tažením okraje nebo skrýt (tlačítko na okraji, dvojklik, klávesy `[` / `]`, na české klávesnici `ú` / `)`). Na notebooku tak graf zabere celou šířku.
- **Automatické ukládání:** práce se průběžně ukládá do prohlížeče. Po zavření a novém otevření programu nabídne tlačítko „Obnovit poslední práci“. Nenahrazuje to uložení projektu do souboru, je to pojistka.
- **Hledání píků** ignoruje zuby v zašuměných oblastech (práh „Min. odstup od šumu (S/N)“, výchozí 5). Popisky blízkých píků se samy rozestoupí.

Podrobná nápověda a klávesové zkratky jsou pod tlačítkem **?** v programu (F1).

## Poznámky
- Bruker OPUS: čtečka je napsaná podle popisu formátu. Pokud se nějaký soubor načte špatně, exportujte ho z OPUSu jako JCAMP-DX nebo DPT.
- Starý Excel `.xls` není podporován. Uložte ho jako `.xlsx` nebo CSV.
- Kopírování obrázku do schránky nemusí fungovat při otevření souboru přímo z disku. Export PNG funguje vždy.
