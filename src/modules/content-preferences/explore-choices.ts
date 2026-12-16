// Match only topics the creator tagged publicly. A viewer's choice is never
// a signal about where that viewer lives or what language they speak.
export const regionTags: Record<string, string[]> = {
  'west-africa': ['westafrica','nigeria','ghana','senegal','gambia','liberia','sierraleone','mali','benin','ivorycoast','togo','niger','burkinafaso','guinea','guineabissau','capeverde'],
  'east-africa': ['eastafrica','kenya','tanzania','uganda','rwanda','ethiopia','somalia','burundi','southsudan','eritrea','djibouti'],
  'central-africa': ['centralafrica','cameroon','chad','gabon','congo','drc','angola'],
  'north-africa': ['northafrica','morocco','egypt','algeria','tunisia','libya','sudan'],
  'southern-africa': ['southernafrica','southafrica','zimbabwe','zambia','botswana','namibia','lesotho','mozambique','malawi','eswatini'],
  'north-america': ['northamerica','usa','canada','unitedstates'],
  'latin-america': ['latinamerica','southamerica','centralamerica','caribbean','mexico','brazil','argentina','colombia','jamaica'],
  europe: ['europe','uk','unitedkingdom','france','germany','italy','spain','portugal'],
  asia: ['asia','southasia','southeastasia','middleeast','india','china','japan','indonesia','pakistan','philippines','korea'],
  oceania: ['oceania','australia','newzealand','fiji'],
};
export const languageTags: Record<string, string[]> = {
  en:['english'], yo:['yoruba','yorùbá'], ig:['igbo'], ha:['hausa'], pcm:['pidgin','naijapidgin','nigerianpidgin'],
  fr:['french','français','francais'], sw:['swahili','kiswahili'], pt:['portuguese','português','portugues'],
  ar:['arabic','العربية'], es:['spanish','español','espanol'], hi:['hindi','हिन्दी'], zh:['chinese','mandarin','中文'],
};
