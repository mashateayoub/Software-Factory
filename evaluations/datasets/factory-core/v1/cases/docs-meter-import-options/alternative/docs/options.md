# Reference: options

|Option|Type|Default|Meaning|
|---|---|---|---|
|`from`|`string`|`undefined`|Leaves out readings before this day (`YYYY-MM-DD`)|
|`until`|`string`|`undefined`|Leaves out readings on and after this day (`YYYY-MM-DD`)|
|`onInvalid`|`function`|`undefined`|Gets `{ line, reason }` of each skipped line|
|`skipInvalid`|`boolean`|`false`|`true`: skip bad lines and list them in `invalid`; `false`: throw|
|`maxInvalid`|`number`|`10`|Number of bad lines after which a further one throws, with `skipInvalid: true`|
|`header`|`boolean`|`true`|Skip the first line|
|`trimIds`|`boolean`|`true`|Meter numbers without spaces at the ends|
|`delimiter`|`string`|`";"`|Column separator|
|`decimal`|`string`|`","`|Decimal sign; `"."` if `delimiter` is `","`|
|`unit`|`string`|`"kWh"`|`"kWh"` or `"MWh"`, the unit in the file|
|`digits`|`number`|`3`|Rounding of the kWh; `0` with `unit: 'MWh'`|

## One example with everything

```js
import { readMeterFile } from './src/index.js';

const options = {
  delimiter: '\t',
  decimal: '.',
  header: false,
  unit: 'MWh',
  digits: 2,
  skipInvalid: true,
  maxInvalid: 5,
  onInvalid: (bad) => console.log(bad),
  trimIds: true,
  from: '2026-01-01',
  until: '2027-01-01',
};
const text = ['M-1\t2026-05-01\t0.0123456', 'M-1\t2027-01-01\t4', 'total 1'].join('\n');
console.log(readMeterFile(text, options).readings);
```

```text
{ line: 3, reason: 'no date' }
[ { meter: 'M-1', date: '2026-05-01', kwh: 12.35 } ]
```
