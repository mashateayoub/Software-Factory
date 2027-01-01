# Options of readMeterFile

`readMeterFile(text, options)` works without options. Options it does not know are ignored.

| Option        | Type     | Default     | Meaning                                                                                             |
| ------------- | -------- | ----------- | --------------------------------------------------------------------------------------------------- |
| `delimiter`   | string   | `';'`       | What separates the columns.                                                                         |
| `decimal`     | string   | `','`       | The decimal sign. When `delimiter` is a comma, the default is a point. The two must be different.    |
| `header`      | boolean  | `true`      | Whether the first line is a heading, which is not read.                                             |
| `unit`        | string   | `'kWh'`     | Unit of the values in the file, `'kWh'` or `'MWh'`. The result is always in kWh.                    |
| `digits`      | number   | `3`         | Decimals of the kWh in the result. When `unit` is `'MWh'`, the default is 0.                        |
| `skipInvalid` | boolean  | `false`     | Go on after a line that cannot be read. Otherwise the first one throws an error.                    |
| `maxInvalid`  | number   | `10`        | With `skipInvalid`: how many bad lines are accepted. One more throws an error.                      |
| `onInvalid`   | function | `undefined` | With `skipInvalid`: called for each bad line with `{ line, reason }`.                               |
| `trimIds`     | boolean  | `true`      | Remove spaces around the meter number.                                                              |
| `from`        | string   | `undefined` | First day of the result, as `2026-01-31`.                                                           |
| `until`       | string   | `undefined` | The day after the last day of the result: readings of this day are left out.                        |

## The format of the file

```js
import { readMeterFile } from './src/index.js';

const file = ' M-1 |2026-01-31|1.5';
const { readings } = readMeterFile(file, { delimiter: '|', decimal: '.', header: false, trimIds: false });
console.log(JSON.stringify(readings));
```

```text
[{"meter":" M-1 ","date":"2026-01-31","kwh":1.5}]
```

## Units and rounding

```js
import { readMeterFile } from './src/index.js';

const file = 'meter;date;value\nM-1;2026-01-31;1,23456';
console.log(readMeterFile(file, { unit: 'MWh' }).readings[0].kwh);
console.log(readMeterFile(file, { unit: 'MWh', digits: 1 }).readings[0].kwh);
```

```text
1235
1234.6
```

## Lines that cannot be read

```js
import { readMeterFile } from './src/index.js';

const file = 'meter;date;value\nM-1;today;5\nM-2;2026-01-31;x\nM-3;2026-01-31;5';
const onInvalid = ({ line, reason }) => console.log(`line ${line}: ${reason}`);
console.log(readMeterFile(file, { skipInvalid: true, onInvalid }).readings.length);
try {
  readMeterFile(file, { skipInvalid: true, maxInvalid: 1 });
} catch (e) {
  console.log(e.message);
}
```

```text
line 2: no date
line 3: no value
1
more than 1 invalid lines
```

## A period

```js
import { readMeterFile } from './src/index.js';

const file = 'meter;date;value\nM-1;2026-01-31;1\nM-1;2026-02-01;2\nM-1;2026-03-01;3';
const { readings } = readMeterFile(file, { from: '2026-02-01', until: '2026-03-01' });
console.log(readings.map((r) => r.date).join(', '));
```

```text
2026-02-01
```
