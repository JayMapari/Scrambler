"""Check the deployed resource wiring without AWS access. Uses cfn-lint's YAML parser."""
import unittest
from pathlib import Path

from cfnlint.decode import decode


class Monitoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        template, errors = decode(str(Path(__file__).with_name("scrambler.yaml")))
        if errors:
            raise ValueError(errors)
        cls.resources = template["Resources"]

    def test_log_group_and_readiness(self):
        task = self.resources["Task"]["Properties"]["ContainerDefinitions"][0]
        logs = task["LogConfiguration"]
        self.assertEqual(logs["LogDriver"], "awslogs")
        group = self.resources[logs["Options"]["awslogs-group"]["Ref"]]
        self.assertEqual(group["Type"], "AWS::Logs::LogGroup")
        self.assertEqual(group["Properties"]["RetentionInDays"], 30)
        targets = self.resources["Service"]["Properties"]["LoadBalancers"][0]["TargetGroupArn"]
        self.assertEqual(self.resources[targets["Ref"]]["Properties"]["HealthCheckPath"], "/readyz")

    def test_alarm_destinations_and_signal(self):
        listener = self.resources["Listener"]["Properties"]
        lb = listener["LoadBalancerArn"]["Ref"]
        targets = listener["DefaultActions"][0]["TargetGroupArn"]["Ref"]
        for name, metric, statistic, comparison, threshold, missing in [
            ("AvailabilityAlarm", "HealthyHostCount", "Minimum", "LessThanThreshold", 1, "breaching"),
            ("ServerErrors", "HTTPCode_Target_5XX_Count", "Sum", "GreaterThanOrEqualToThreshold", 5, "notBreaching"),
        ]:
            with self.subTest(name=name):
                alarm = self.resources[name]["Properties"]
                self.assertEqual(alarm["Namespace"], "AWS/ApplicationELB")
                self.assertEqual(alarm["MetricName"], metric)
                self.assertEqual(alarm["Statistic"], statistic)
                self.assertEqual(alarm["ComparisonOperator"], comparison)
                self.assertEqual(alarm["Threshold"], threshold)
                self.assertEqual(alarm["TreatMissingData"], missing)
                self.assertTrue(alarm.get("ActionsEnabled", True))
                self.assertIn({"Ref": "AlarmTopicArn"}, alarm["AlarmActions"])
                self.assertEqual({d["Name"]: d["Value"]["Fn::GetAtt"] for d in alarm["Dimensions"]}, {
                    "LoadBalancer": [lb, "LoadBalancerFullName"],
                    "TargetGroup": [targets, "TargetGroupFullName"],
                })


if __name__ == "__main__":
    unittest.main(verbosity=2)
