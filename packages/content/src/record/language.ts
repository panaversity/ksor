/**
 * The language a document is written in, and which way it reads (record spec
 * §2.8). A label for the page's `lang` and `dir`: nothing is translated by it.
 *
 * The tables are written down rather than asked of `Intl`, whose data differs
 * between Node versions: one record must not pass on one machine and be refused
 * on another. They are ISO 639, and the CLDR 48 likely scripts.
 */
import type { Refusal } from "./refusal.js";

export interface Language {
  /** A BCP 47 tag: `ur`, `zh-Hant`, `pa-Arab-PK`. */
  readonly lang: string;
  readonly dir: "ltr" | "rtl";
}

/** Every two-letter code, with the three-letter codes that mean the same. */
const TWO_LETTER: ReadonlyMap<string, readonly string[]> = new Map(
  `aa:aar ab:abk ae:ave af:afr ak:aka am:amh an:arg ar:ara as:asm av:ava ay:aym az:aze ba:bak
be:bel bg:bul bi:bis bm:bam bn:ben bo:bod/tib br:bre bs:bos ca:cat ce:che ch:cha co:cos cr:cre
cs:ces/cze cu:chu cv:chv cy:cym/wel da:dan de:deu/ger dv:div dz:dzo ee:ewe el:ell/gre en:eng
eo:epo es:spa et:est eu:baq/eus fa:fas/per ff:ful fi:fin fj:fij fo:fao fr:fra/fre fy:fry ga:gle
gd:gla gl:glg gn:grn gu:guj gv:glv ha:hau he:heb hi:hin ho:hmo hr:hrv ht:hat hu:hun hy:arm/hye
hz:her ia:ina id:ind ie:ile ig:ibo ii:iii ik:ipk io:ido is:ice/isl it:ita iu:iku ja:jpn jv:jav
ka:geo/kat kg:kon ki:kik kj:kua kk:kaz kl:kal km:khm kn:kan ko:kor kr:kau ks:kas ku:kur kv:kom
kw:cor ky:kir la:lat lb:ltz lg:lug li:lim ln:lin lo:lao lt:lit lu:lub lv:lav mg:mlg mh:mah
mi:mao/mri mk:mac/mkd ml:mal mn:mon mr:mar ms:may/msa mt:mlt my:bur/mya na:nau nb:nob nd:nde
ne:nep ng:ndo nl:dut/nld nn:nno no:nor nr:nbl nv:nav ny:nya oc:oci oj:oji om:orm or:ori os:oss
pa:pan pi:pli pl:pol ps:pus pt:por qu:que rm:roh rn:run ro:ron/rum ru:rus rw:kin sa:san sc:srd
sd:snd se:sme sg:sag si:sin sk:slk/slo sl:slv sm:smo sn:sna so:som sq:alb/sqi sr:srp ss:ssw
st:sot su:sun sv:swe sw:swa ta:tam te:tel tg:tgk th:tha ti:tir tk:tuk tl:tgl tn:tsn to:ton tr:tur
ts:tso tt:tat tw:twi ty:tah ug:uig uk:ukr ur:urd uz:uzb ve:ven vi:vie vo:vol wa:wln wo:wol xh:xho
yi:yid yo:yor za:zha zh:chi/zho zu:zul`
    .split(/\s/)
    .map((entry) => [entry.slice(0, 2), entry.slice(3).split("/")] as const),
);

const words = (text: string): ReadonlySet<string> => new Set(text.split(/\s/));

const RTL_SCRIPTS = words("Adlm Arab Aran Hebr Mand Mend Nkoo Rohg Samr Syrc Thaa");

/** Languages written right to left when the tag names no script. */
const RTL_LANGUAGES = words(`ar dv fa he ks ps sd ug ur yi
aao abh abv acm acq acw acx adf aeb aec aee aeq afb aib aii aij aiq ajp ajt aju amw apc apd arb arc
arq ars ary arz ask atn auj auz avd avl ayh ayl ayn ayp azb bal bcc bdz bej bft bgn bgp bhe bhm bhn
bjf bjm bqi brh brk bsh bsk chg cja ckb cld clh czk dcc def deh dgl dmk dml drw esh fay faz fia fub
gbz ggg gha ghr gig gjk gju glh glk grr gwc gwf gwt gzi hac haz hbo hkh hnd hno hoh hrt hrz hss huy
isk itk jad jat jbe jbn jdg jnd jog jpa jpr jrb jye kbu kby kcy kfm khw klj kmz kqd ktl kvx kxp kzh
lad lah lhs lki lrc lrk lrl lsa lsd lss luv luz mby mde mey mfa mfi mhj mid mki mnj mve mvy myz mzb
mzn nli nlm nqo ntz nyq oar odk oru ota pbt pbu pes phl phr phv plk pmu pnb prc prd prs prx psh psi
pst qxq rdb rhg rmt sam sbn scl sdb sdf sdg sdh sds sgl sgr sgy shd shm shu shv siy siz skr smp smy
sqo sqt srh srz ssh sts swb syc syn syr tjo tks tmr tnf tov tra trg trm trw ush uzs vaf vgr vmh wbk wlo
wne wni wsv xhe xka xkc xkj xkp xvi ydd ydg yhd yih yud zba zdj zrp zum`);

/** Where a language is written the other way from what it is elsewhere. */
const OTHER_WAY_THERE =
  words(`az-IQ az-IR ha-CM ha-SD kk-AF kk-CN kk-IR kk-MN ku-IQ ku-IR ku-LB ky-CN
mey-SN ms-CC pa-PK sd-IN tg-PK ug-KZ ug-MN uz-AF`);

const TAG = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i;

/** The two-letter code a three-letter one should have been, or null. */
function shorter(language: string): string | null {
  for (const [two, threes] of TWO_LETTER) if (threes.includes(language)) return two;
  return null;
}

/** The label a value stands for; undefined when there is none, or it is not one. */
export function languageOf(value: unknown): Language | undefined {
  const parts = typeof value === "string" ? TAG.exec(value) : null;
  if (parts === null) return undefined;
  const language = parts[1]!.toLowerCase();
  if (language.length === 2 ? !TWO_LETTER.has(language) : shorter(language) !== null)
    return undefined;
  const script = parts[2] && parts[2][0]!.toUpperCase() + parts[2].slice(1).toLowerCase();
  const region = parts[3]?.toUpperCase();
  const rtl =
    script === undefined
      ? RTL_LANGUAGES.has(language) !== OTHER_WAY_THERE.has(`${language}-${region}`)
      : RTL_SCRIPTS.has(script);
  return {
    lang: [language, script, region].filter((part) => part !== undefined).join("-"),
    dir: rtl ? "rtl" : "ltr",
  };
}

const EXAMPLES =
  "`en` for English, `ur` for Urdu, `ar` for Arabic, `zh-Hant` for Traditional Chinese";

/** `language:` on a document, or in `instance.md`; null when it is a language. */
export function checkLanguage(value: unknown, path: string): Refusal | null {
  if (languageOf(value) !== undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const hyphens = languageOf(text.replaceAll("_", "-"))?.lang;
  const near = hyphens ?? shorter(text.toLowerCase());
  return {
    slug: "ksor-language-unknown",
    path,
    why: `\`language: ${text}\` is not a language code — the page tells a browser and a screen reader which language to expect and which way it reads, and neither knows this one`,
    fix:
      near === null
        ? `write its short code: ${EXAMPLES}. If the key means something else in your record, rename it, for example to \`doc_language\``
        : `write \`${near}\``,
  };
}
