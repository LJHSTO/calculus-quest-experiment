'use strict';
const legacy = require('./three-arm-design-v1');
const r26 = require('./three-arm-measures-r26');
const r28 = require('./three-arm-measures-r28');
const r29 = require('./three-arm-measures-r29');
const r31 = require('./three-arm-measures-r31');
const r32 = require('./three-arm-measures-r32');
const r33 = require('./three-arm-measures-r33');
const r34 = require('./three-arm-measures-r34');
const r35 = require('./three-arm-measures-r35');
const r36 = require('./three-arm-measures-r36');
const r37 = require('./three-arm-measures-r37');
const r38 = require('./three-arm-measures-r38');
const r39 = require('./three-arm-measures-r39');
const r40 = require('./three-arm-measures-r40');
const r41 = require('./three-arm-measures-r41');
const r42 = require('./three-arm-measures-r42');
const r43 = require('./three-arm-measures-r43');
const r45 = require('./three-arm-measures-r45');
const latest = require('./three-arm-measures-r50');
const r51 = require('./three-arm-measures-r51');
const r54 = require('./three-arm-measures-r54');
const r55 = require('./three-arm-measures-r55');
const r44 = require('./three-arm-measures-r44');
const clone = value => JSON.parse(JSON.stringify(value));
const known = new Map([legacy,r26,r28,r29,r31,r32,r33,r34,r35,r36,r37,r38,r39,r40,r41,r42,r43,r44,r45,latest,r51,r54,r55].map(instrument => [instrument.version,instrument]));
function current() { return clone(r55); }
function forVersion(version) { return known.has(version) ? clone(known.get(version)) : null; }
function forProtocol(protocol) {
  if (!protocol || typeof protocol.measuresVersion !== 'string') return null;
  if (protocol.instruments) {
    return protocol.instruments.version === protocol.measuresVersion ? clone(protocol.instruments) : null;
  }
  return forVersion(protocol.measuresVersion);
}
module.exports = { version: r55.version, versions: [...known.keys()], current, forVersion, forProtocol };
