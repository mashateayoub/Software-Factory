/*
 * The checksum of every template text this code has shipped, oldest first. A stored version that says it
 * came from the repository is believed only if its text is listed here: a database row cannot prove that
 * itself (ADR 0034). When a template changes, add the new checksum and keep the old ones, so that runs
 * that started with them can go on.
 */
export const SHIPPED_CHECKSUMS: Readonly<Record<string, readonly string[]>> = {
  'analyze.causes': ['a8d1d3a7c8fa9fe35977a8fc71d9d60e4524ea95b7e41835c4e7d0be127e9218'],
  'analyze.improvement': ['1e66fe0456e8700b178054ee977c48a39cd095ee4235966c4a47376836e8baa2'],
  'mode.analyze': ['e2c9a97e841f19a52d87c4cf42da10eb937829fe250a86679730843eb64e31b1'],
  'mode.implement': ['28149c1cbc3dfb22c339ef13d7a832dbd22fcf87a3442665bf88920493e28776'],
  'mode.plan': ['554e52f8d8ff96b55dbb3eafdb79e10f05abab784f9b4aab78495b095a2ab67e'],
  'mode.review': ['7894b23eecfe60c426fd3345e5652b17e84d7ad6790ea07b889e11ecbb2675a6'],
  'mode.specify': ['35f74f469aac7fc88b077e19a2550eb80e3d1f873f8ea473c7f5ea2b694421b6'],
  'mode.verify': [
    '51b88bbb26e99682aa72590a7f0da5d1e3dc59bf6ff9a8dae7117433e5d9326a',
    '272c37a123acef278dd38fc1964e2205adf8a8c7f0d551a46df8aeb96a8ea274',
  ],
  'review.rubric': [
    '345d842c52b8d85f4099eb170c7c81be77b38065446903640d581ba4a03a2a26',
    '3634894a6aa6d6a66820c2147cd91d7983aaf169bb1b027ae41fb0e3bdab77d2',
  ],
  'role.architecture-reviewer': ['13d3d622dff31f7ec79b4c23911597cbc457254d04dc43d4b1e83d5568a96715'],
  'role.business-analyst': ['b904109d4f412ba97fab079cfe212b1eb710a019a1b4319292ee8a56f8621af6'],
  'role.product-manager': ['41a2be58665b82662e8addb74f3eeab2fa70aaf9747720ee62b7450796e448fe'],
  'role.solution-architect': [
    '37277ca62ce93b43ee067c1bf916b73394042cd5467a50e5cd2a4bc95aff5007',
    '7792d9e1d7e479ddee8cadc55b449c992df4f15771d73107a8c31d726947f48d',
  ],
  'rule.context': ['1ccdca8a9319ec7f8ab04ce534df1a411b0d851d58db82f939292e716164105b'],
  'rule.planning': ['179937e872ee8fa6ebfa6913a5a53c5ec0c20e2ab5737d51d71417cf2113283c'],
  'rule.routing': ['5b848fb6edec4facc10f43fe4f39872fc62a1e50724080371b352dedbe978ac0'],
  'specify.architecture-reviewer': ['6186824b97e47b81f57ad340d7f773a86d449cc18e0395824f5ce861029ba2e5'],
  'specify.architecture-reviewer.criteria': [
    'f863ff329b91457189ba632cb266e0612e7f06cbfeadf205077e4052e05ae8e4',
  ],
  'specify.business-analyst': ['b976571642f5b3dd00482aa19f4efed10ab5e52dd2681dafb43658bf64b121db'],
  'specify.business-analyst.criteria': [
    'b22db5913e800791366bd034dd88147250099502864fec6727cb8906699001a6',
    '71857b912a24fe2c8141b27ec647855e6318aa89f7dbfad0b4c736de944879e2',
  ],
  'specify.product-manager': ['6353a8d213d838a81abea93b715d7de0c1eb1e9be5372a25c40f7a19c7eb6453'],
  'specify.product-manager.criteria': [
    '80b62630d64907b198e36ac8b0c9e24d77ec45300647db8a4cc9179c18b3cd34',
    '60ea2ced5cd3acd04465fe3360926bbed8751c45c17a4968554fdd81d8376077',
    '1512e12ce351c132307dc87f70b9b71abd30b977d000f5fa9a80e9d97ff49435',
  ],
  'specify.solution-architect': ['53dffa6e6e601e29c90adad410c4ddd199f9689050b037de799ce02367effc96'],
  'specify.solution-architect.criteria': [
    '62dce5be778720ff6abf29964d451a3d46c7caebda39288e032e4b8f9c58779f',
    '6faf4b9d18ed2927fabdc4b28f9f3a8fbf4d81b740b9f8ea208c6f3240988553',
    '69c38e043ed11c4acbfbee4b2037448919b980027cc551fa2d27082bef43e0fe',
  ],
};
