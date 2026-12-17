// kubelet stats(nodes/proxy)로 PVC 사용량을 읽는다. 권한이 없으면 allowed=false 로 두어 pvc 규칙을 "측정 불가" 로 표시한다.
import { K8sError, type KubeApi } from '../k8s/client.ts';

export class PvcStats {
  usage = new Map<string, { used: number; cap: number }>();
  /** null = 아직 모름, false = 권한 없음/읽을 수 없음 */
  allowed: boolean | null = null;

  get(ns: string, name: string): { used: number; cap: number } | null { return this.usage.get(`${ns}/${name}`) ?? null; }

  async poll(api: KubeApi, nodeNames: string[]): Promise<void> {
    const next = new Map<string, { used: number; cap: number }>();
    let ok = 0, denied = 0;
    for (const node of nodeNames) {
      try {
        const sum = await api.getJson(`/api/v1/nodes/${encodeURIComponent(node)}/proxy/stats/summary`);
        ok++;
        for (const pod of sum.pods ?? []) for (const v of pod.volume ?? []) {
          if (v.pvcRef?.name && typeof v.usedBytes === 'number' && typeof v.capacityBytes === 'number') next.set(`${v.pvcRef.namespace}/${v.pvcRef.name}`, { used: v.usedBytes, cap: v.capacityBytes });
        }
      } catch (e) {
        if (e instanceof K8sError && (e.status === 403 || e.status === 401)) denied++;
      }
    }
    if (nodeNames.length === 0) return;
    this.allowed = ok > 0 ? true : denied > 0 ? false : this.allowed;
    if (ok > 0) this.usage = next;
  }
}
