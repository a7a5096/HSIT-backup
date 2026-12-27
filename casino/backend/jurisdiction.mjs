// Geography gates are deliberately independent of a claimed Curaçao licence.
// This code checks recorded operator evidence, not the user's network location.
const reject = message => { throw new Error(message); };
const country = value => typeof value==='string' ? value.trim().toUpperCase() : '';
const province = value => typeof value==='string' ? value.trim().toUpperCase() : '';

function allowedCountries(env) {
  return new Set(String(env.ALLOWED_PLAYER_COUNTRIES||'').split(',').map(x=>x.trim().toUpperCase()).filter(Boolean));
}
function checkProvince(countryCode, provinceCode, label) {
  if(countryCode!=='CA')return;
  if(!/^[A-Z]{2}$/.test(provinceCode))reject(label+' province verification required');
  if(provinceCode==='AB')reject('Alberta residents and participants are prohibited');
}
export function operatorLocationEvidence(input,env,now=Date.now()){
  const jurisdiction=country(input.jurisdiction),
    current_country=country(input.currentCountry),
    residence_province=province(input.residenceProvince),
    current_province=province(input.currentProvince);
  const allowed=allowedCountries(env);
  if(!/^[A-Z]{2}$/.test(jurisdiction)||!/^[A-Z]{2}$/.test(current_country)||
    !allowed.has(jurisdiction)||!allowed.has(current_country))reject('Player jurisdiction is not enabled');
  checkProvince(jurisdiction,residence_province,'Residence');
  checkProvince(current_country,current_province,'Current location');
  if(typeof input.locationEvidenceReference!=='string'||input.locationEvidenceReference.trim().length<8)
    reject('Verified current location evidence required');
  return {jurisdiction,current_country,residence_province,current_province,
    location_verified_at:now,location_evidence_reference:input.locationEvidenceReference.trim()};
}
export function requireAllowedLocation(player,env,now=Date.now()){
  if(!player)reject('Player verification required');
  const permitted=allowedCountries(env), jurisdiction=country(player.jurisdiction),
    current=country(player.current_country);
  if(!permitted.has(jurisdiction)||!permitted.has(current))reject('Player jurisdiction is not approved');
  checkProvince(jurisdiction,province(player.residence_province),'Residence');
  checkProvince(current,province(player.current_province),'Current location');
  const updated=BigInt(player.location_verified_at||0n), time=BigInt(now);
  const ttl=BigInt(Number(env.LOCATION_EVIDENCE_TTL_MS||3600000));
  if(updated<=0n||updated>time||time-updated>ttl)reject('Current location verification required');
  return true;
}
