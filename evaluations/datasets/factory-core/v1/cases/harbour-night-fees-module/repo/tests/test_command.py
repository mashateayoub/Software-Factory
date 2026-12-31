import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Command(unittest.TestCase):
    def test_the_example_file(self):
        with tempfile.TemporaryDirectory() as folder:
            run = subprocess.run(
                [sys.executable, str(ROOT / "bill.py"), str(ROOT / "visits.example.txt"), "2026-07"],
                cwd=folder,
                capture_output=True,
                text=True,
            )
        self.assertEqual(run.returncode, 0)
        self.assertIn("NIGHT FEES 2026-07", run.stdout)
        self.assertIn("Lotte", run.stdout)


if __name__ == "__main__":
    unittest.main()
