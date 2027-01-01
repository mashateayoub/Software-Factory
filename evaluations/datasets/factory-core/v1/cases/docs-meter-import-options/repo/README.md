# meter-import

Reads the files in which grid operators send meter readings.

```js
import { readMeterFile } from './src/index.js';

const { readings } = readMeterFile('meter;date;value\nM-1;2026-01-31;1204,5\nM-2;2026-01-31;88');
console.log(JSON.stringify(readings));
```

```text
[{"meter":"M-1","date":"2026-01-31","kwh":1204.5},{"meter":"M-2","date":"2026-01-31","kwh":88}]
```

All values are given back in kWh, rounded to two decimals:

```js
import { readMeterFile } from './src/index.js';

const { readings } = readMeterFile('M-7,2026-01-31,1204.5678', { delimiter: ',', header: false });
console.log(readings[0].kwh);
```

```text
1204.57
```

Lines that cannot be read are skipped. The options used most are `delimiter` (default `;`), `decimal` (default `.`)
and `encoding`.

Run the tests with `npm test`.
