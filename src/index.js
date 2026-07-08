'use strict';

// Barrel file: re-exports everything so consumers can either
//   const { checkDomain } = require('term-hunter-lite');
// or reach into a single module directly, e.g.
//   const { checkDomain } = require('term-hunter-lite/src/domain');

module.exports = {
  ...require('./llm'),
  ...require('./domain'),
  ...require('./feeds'),
  ...require('./filters'),
  ...require('./scoring'),
  ...require('./alerts'),
  ...require('./pipeline')
};
