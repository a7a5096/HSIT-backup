import test from 'node:test';
import assert from 'node:assert/strict';
import { operatorLocationEvidence, requireAllowedLocation } from '../backend/jurisdiction.mjs';

const env={ALLOWED_PLAYER_COUNTRIES:'CA,US,NL'};
const now=1800000000000;
function approval(fields={}) {
 return {jurisdiction:'CA',currentCountry:'CA',residenceProvince:'ON',currentProvince:'BC',
    locationEvidenceReference:'operator-record-1234',...fields};
}
test('Alberta residence and current presence both reject operator approvals',()=>{
 assert.throws(()=>operatorLocationEvidence(approval({residenceProvince:'AB'}),env,now),/Alberta/);
 assert.throws(()=>operatorLocationEvidence(approval({currentProvince:'AB'}),env,now),/Alberta/);
 assert.throws(()=>operatorLocationEvidence(approval({residenceProvince:''}),env,now),/province/);
 assert.throws(()=>operatorLocationEvidence(approval({currentProvince:''}),env,now),/province/);
 assert.throws(()=>operatorLocationEvidence(approval({currentCountry:'FR'}),env,now),/not enabled/);
 assert.throws(()=>operatorLocationEvidence(approval({locationEvidenceReference:''}),env,now),/evidence/);
});
test('approved provinces must be fresh for wagering and deposit address issuance',()=>{
 const location=operatorLocationEvidence(approval(),env,now);
 assert.equal(location.current_country,'CA');
 assert.equal(requireAllowedLocation(location,env,now+1000),true);
 assert.throws(()=>requireAllowedLocation({...location,location_verified_at:0n},env,now),/Current location/);
 assert.throws(()=>requireAllowedLocation({...location,location_verified_at:now-3600001},env,now),/Current location/);
 assert.throws(()=>requireAllowedLocation({...location,residence_province:'AB'},env,now),/Alberta/);
 assert.throws(()=>requireAllowedLocation({...location,current_province:'AB'},env,now),/Alberta/);
 assert.throws(()=>requireAllowedLocation({...location,current_country:''},env,now),/approved/);
});
test('non-Canadian resident physically in Alberta is blocked',()=>{
 const x=approval({jurisdiction:'NL',residenceProvince:'',currentCountry:'CA',currentProvince:'AB'});
 assert.throws(()=>operatorLocationEvidence(x,env,now),/Alberta/);
});
