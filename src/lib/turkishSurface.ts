// Conservative nominal inflections. Prefix equality is not Turkish stemming:
// ev != evren/evet/evlilik, oda != odak, masa != masal, rota != rotasyon.
const nominalSuffix = /^(?:(?:lar|ler))?(?:(?:[ıiuü]m[ıiuü]z|[ıiuü]n[ıiuü]z|m[ıiuü]z|n[ıiuü]z|[ıiuü]m|[ıiuü]n|s[ıiuü]|[ıiuü]|m|n))?(?:(?:[yn]?[aeıiuü]|n?[dt][ae]n?|n?[ıiuü]n|[yn]?l[ae]))?(?:ki)?$/u;

export function matchesSurfaceNoun(term: string, stem: string): boolean {
  if (term === stem) return true;
  if (term.startsWith(stem) && nominalSuffix.test(term.slice(stem.length))) return true;
  // Regular softening before a vowel: sokak→sokağı, yatak→yatağında.
  const softened = stem.endsWith("k") ? stem.slice(0, -1) + "ğ"
    : stem.endsWith("p") ? stem.slice(0, -1) + "b"
      : stem.endsWith("t") ? stem.slice(0, -1) + "d" : stem;
  return softened !== stem && term.startsWith(softened) &&
    /^[aeıioöuü]/u.test(term.slice(softened.length)) && nominalSuffix.test(term.slice(softened.length));
}
