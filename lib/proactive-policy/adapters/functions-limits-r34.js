'use strict';
// The revised checks retain their response keys and scoring. Existing runs may
// still request the previous adapter through the protocol configuration.
const prior=require('./functions-limits-r16');
const {presentation}=require('../../assessments/functions-limits-checks-r34');
module.exports=Object.freeze({...prior,version:'functions-limits-adapter-r34',verificationVersion:'functions-limits-checks-r34',
  publicVerificationCheck(...args){return presentation(prior.publicVerificationCheck(...args));},
  nextVerificationCheck(...args){return presentation(prior.nextVerificationCheck(...args));}
});
