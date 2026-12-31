import json
import os
import subprocess
import sys
import tempfile
import unittest


def run(*args):
    return subprocess.run([sys.executable, "-m", "coldstore", *args], capture_output=True, text=True)


SAMPLE = ["samples/night.csv", "--limits", "samples/limits.json", "--now", "2026-03-02T06:00"]


class CommandTest(unittest.TestCase):
    def test_sample(self):
        r = run(*SAMPLE)
        self.assertEqual(
            r.stdout,
            "dairy      4.1 .. 5.9     ALARM above 5.0 for 30 min (new)\n"
            "fish       1.2 .. 2.3     ok\n"
            "freezer    -21.5 .. -20.8 ok\n"
            "ramp       9.0 .. 9.0     no limit\n"
            "1 of 4 sensors in alarm\n",
        )
        self.assertEqual(r.stderr, "line 9: ignored\n")
        self.assertEqual(r.returncode, 1)

    def test_known_alarm_does_not_raise_the_exit_code(self):
        with tempfile.TemporaryDirectory() as folder:
            state = os.path.join(folder, "state.json")
            self.assertEqual(run(*SAMPLE, "--state", state).returncode, 1)
            with open(state, encoding="utf-8") as f:
                self.assertEqual(json.load(f), ["dairy"])
            second = run(*SAMPLE, "--state", state)
            self.assertEqual(second.returncode, 0)
            self.assertNotIn("(new)", second.stdout)


if __name__ == "__main__":
    unittest.main()
