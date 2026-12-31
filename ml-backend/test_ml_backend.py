import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from ml_engine import CLASSIFICATION_ALGOS, REGRESSION_ALGOS, run_supervised_training
from model_registry import delete_model, list_models


class TestPrismMlBackend(unittest.TestCase):
    def setUp(self):
        self.created_model_ids = []

    def tearDown(self):
        for mid in self.created_model_ids:
            delete_model(mid)

    def test_all_regression_models_and_null_target_alignment(self):
        rows = []
        for i in range(60):
            region = ["North", "South", "East"][i % 3]
            qty = (i % 10) + 1
            disc = (i % 5) * 0.05
            base = {"North": 20, "South": 10, "East": 5}[region]
            target = None if i in (2, 17) else round(base + qty * 12.5 - disc * 40, 2)
            rows.append(
                {
                    "region": region,
                    "quantity": qty,
                    "discount": None if i == 5 else disc,
                    "profit": target,
                }
            )

        res = run_supervised_training(
            {
                "datasetName": "UnitOrders",
                "rows": rows,
                "task": "regression",
                "targetColumn": "profit",
                "featureColumns": ["region", "quantity", "discount"],
                "algorithms": REGRESSION_ALGOS,
                "testSize": 0.2,
                "saveBestModel": True,
            }
        )
        self.assertEqual(len(res["results"]), 6)
        self.assertEqual(res["totalRows"], 60)
        self.assertEqual(res["validRows"], 58)
        self.assertEqual(res["droppedTargetRows"], 2)
        self.assertIsNotNone(res["savedModel"])
        self.created_model_ids.append(res["savedModel"]["id"])

        best = res["results"][0]
        self.assertGreater(best["metrics"]["testR2"], 0.7)
        self.assertEqual(len(best["predictions"]), 60)
        self.assertIsNone(best["predictions"][2])
        self.assertIsNone(best["predictions"][17])
        self.assertIsNotNone(best["predictions"][0])
        self.assertEqual(len(best["featureImportance"]), 3)
        self.assertTrue(len(best["residualHistogram"]) > 0)

        # Ensure saved model shows up in registry
        ids = [m["id"] for m in list_models()]
        self.assertIn(res["savedModel"]["id"], ids)

    def test_all_classification_models_with_string_labels(self):
        rows = []
        for i in range(60):
            seg = ["Enterprise", "SMB", "Startup"][i % 3]
            disc = 0.05 if i % 2 == 0 else 0.28
            score = 80 if disc < 0.1 else 25
            status = "Refunded" if (disc > 0.2 and i % 4 != 0) else "Completed"
            rows.append(
                {
                    "segment": seg,
                    "discount": disc,
                    "score": score + (i % 7),
                    "status": status,
                }
            )

        res = run_supervised_training(
            {
                "datasetName": "UnitOrdersCls",
                "rows": rows,
                "task": "classification",
                "targetColumn": "status",
                "featureColumns": ["segment", "discount", "score"],
                "algorithms": CLASSIFICATION_ALGOS,
                "testSize": 0.25,
                "saveBestModel": True,
            }
        )
        self.assertEqual(len(res["results"]), 6)
        self.assertIsNotNone(res["savedModel"])
        self.created_model_ids.append(res["savedModel"]["id"])

        best = res["results"][0]
        self.assertIn("confusionMatrix", best)
        self.assertEqual(best["confusionMatrix"]["labels"], ["Completed", "Refunded"])
        self.assertGreaterEqual(best["metrics"]["testAccuracy"], 0.7)
        self.assertIn(best["predictions"][0], ["Completed", "Refunded"])
        self.assertEqual(len(best["confidences"]), 60)
        self.assertIsNotNone(best["rocCurve"])

    def test_health_endpoint_if_httpx_available(self):
        try:
            from fastapi.testclient import TestClient
            from main import app
        except Exception:
            self.skipTest("httpx/TestClient not installed")
        client = TestClient(app)
        resp = client.get("/api/ml/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertIn("sklearn", data)
        self.assertIn("xgboost", data)


if __name__ == "__main__":
    unittest.main()
