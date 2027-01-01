# meter-import

Reads the files in which grid operators send meter readings. See [all options](./docs/options.md).

```js
import { readMeterFile } from './src/index.js';

const { readings } = readMeterFile('meter;date;value\nM-1;2026-01-31;1204,5\nM-2;2026-01-31;88');
console.log(JSON.stringify(readings));
```

This prints:

```text
[{"meter":"M-1","date":"2026-01-31","kwh":1204.5},{"meter":"M-2","date":"2026-01-31","kwh":88}]
```

Another column separator, and no heading:

```js
import { readMeterFile } from './src/index.js';

const { readings } = readMeterFile('M-7,2026-01-31,1204.5678', { delimiter: ',', header: false });
console.log(readings[0].kwh);
```

```text
1204.568
```

By default the first line that cannot be read throws an error.

Run the tests with `npm test`.
