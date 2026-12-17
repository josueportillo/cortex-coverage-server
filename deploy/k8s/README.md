# Plain Kubernetes manifests

The Helm chart in [`../helm/cortex-coverage`](../helm/cortex-coverage/README.md) rendered with its
default values, for clusters where Helm is not an option. Do not edit `cortex-coverage.yaml` by
hand: change the chart and regenerate it (CI fails when the two differ).

```sh
kubectl apply -k deploy/k8s
kubectl -n cortex-coverage rollout status deploy/cortex-coverage
kubectl -n cortex-coverage port-forward svc/cortex-coverage 8080:80   # http://127.0.0.1:8080
```

To change the image, an ingress or the database Secret, either use the chart or add a Kustomize
overlay on top of this folder (`images:`, `patches:`). The defaults run one pod that keeps SQLite on a
5 Gi PersistentVolumeClaim, with no ingress and a NetworkPolicy that allows DNS, 443 and 5432 out.
For several pods on PostgreSQL, use the chart with a database Secret.
