import { describe, expect, test } from 'vitest';
import { DEVICES } from '../../src/lib/devices';
import { NVIDIA_PATTERNS, matchNvidia } from './nvidiaMatch';

const id = (name: string, mib: number) => {
  const r = matchNvidia(name, mib);
  return r.kind === 'match' ? r.deviceId : r.kind;
};

describe('matchNvidia', () => {
  test('every pattern points at a real device', () => {
    for (const { deviceId } of NVIDIA_PATTERNS) {
      expect(DEVICES.some((d) => d.id === deviceId)).toBe(true);
    }
  });

  test('Ti / Super / plain variants resolve to the right row (order-sensitive)', () => {
    expect(id('NVIDIA GeForce RTX 5070 Ti', 16303)).toBe('rtx-5070-ti');
    expect(id('NVIDIA GeForce RTX 5070', 12227)).toBe('rtx-5070');
    expect(id('NVIDIA GeForce RTX 5060 Ti', 16311)).toBe('rtx-5060-ti-16gb');
    expect(id('NVIDIA GeForce RTX 5060', 8151)).toBe('rtx-5060');
    expect(id('NVIDIA GeForce RTX 4070 Ti SUPER', 16376)).toBe('rtx-4070-ti-super');
    expect(id('NVIDIA GeForce RTX 3090 Ti', 24564)).toBe('rtx-3090-ti');
  });

  test('Ampere / Ada consumer variants', () => {
    expect(id('NVIDIA GeForce RTX 3060 Ti', 8192)).toBe('rtx-3060-ti');
    expect(id('NVIDIA GeForce RTX 3060', 12288)).toBe('rtx-3060-12gb');
    expect(id('NVIDIA GeForce RTX 3080 Ti', 12288)).toBe('rtx-3080-ti');
    expect(id('NVIDIA GeForce RTX 3080', 10240)).toBe('rtx-3080-10gb');
    expect(id('NVIDIA GeForce RTX 3080', 12288)).toBe('rtx-3080-12gb');
    expect(id('NVIDIA GeForce RTX 3070 Ti', 8192)).toBe('rtx-3070-ti');
    expect(id('NVIDIA GeForce RTX 3070', 8192)).toBe('rtx-3070');
    expect(id('NVIDIA GeForce RTX 4060', 8188)).toBe('rtx-4060');
    expect(id('NVIDIA GeForce RTX 4070 SUPER', 12282)).toBe('rtx-4070-super');
    expect(id('NVIDIA GeForce RTX 4070', 12282)).toBe('rtx-4070');
  });

  test('cloud cards', () => {
    expect(id('NVIDIA L4', 23034)).toBe('l4');
    expect(id('NVIDIA A10G', 23028)).toBe('a10g');
    expect(id('NVIDIA L40S', 46068)).toBe('l40s');
    expect(id('NVIDIA A100-SXM4-40GB', 40960)).toBe('a100-40gb');
    expect(id('NVIDIA A100-SXM4-80GB', 81920)).toBe('a100-80gb-sxm');
    expect(id('NVIDIA A100 80GB PCIe', 81920)).toBe('a100-80gb');
  });

  test('a VRAM variant we have no preset for is not mapped onto a sibling', () => {
    // A 12 GB 3060 Ti doesn't exist; it must not fall through to the 12 GB 3060 row.
    expect(id('NVIDIA GeForce RTX 3060 Ti', 12288)).toBe('unknown');
    expect(id('NVIDIA GeForce RTX 5070 Ti', 12227)).toBe('unknown');
  });

  test('workstation cards: PRO 6000 Blackwell (incl. Max-Q) vs 6000 Ada vs A6000', () => {
    expect(id('NVIDIA RTX PRO 6000 Blackwell Workstation Edition', 97887)).toBe(
      'rtx-pro-6000-blackwell',
    );
    expect(id('NVIDIA RTX PRO 6000 Blackwell Max-Q Workstation Edition', 97887)).toBe(
      'rtx-pro-6000-blackwell',
    );
    expect(id('NVIDIA RTX 6000 Ada Generation', 49140)).toBe('rtx-6000-ada');
    expect(id('NVIDIA RTX A6000', 49140)).toBe('rtx-a6000');
  });

  test('datacenter parts at their nvidia-smi totals', () => {
    expect(id('NVIDIA B200', 183359)).toBe('b200');
    expect(id('NVIDIA H200', 143771)).toBe('h200-sxm');
    expect(id('NVIDIA H100 80GB HBM3', 81559)).toBe('h100-sxm');
    expect(id('NVIDIA H100 PCIe', 81559)).toBe('h100-pcie');
  });

  test('laptop GPUs are refused rather than mapped to the desktop part', () => {
    expect(id('NVIDIA GeForce RTX 5060 Laptop GPU', 8151)).toBe('laptop');
    expect(id('NVIDIA GeForce RTX 5080 Laptop GPU', 16303)).toBe('laptop');
  });
});

describe('matchNvidia — round-3 additions', () => {
  const id = (n: string, mib: number) => {
    const r = matchNvidia(n, mib);
    return r.kind === 'match' ? r.deviceId : r.kind;
  };
  test('8 GB Ti variants split from the 16 GB ones by VRAM', () => {
    expect(id('NVIDIA GeForce RTX 4060 Ti', 8188)).toBe('rtx-4060-ti-8gb');
    expect(id('NVIDIA GeForce RTX 5060 Ti', 8151)).toBe('rtx-5060-ti-8gb');
  });
  test('RTX PRO 4000 SFF gets its own (slower) device', () => {
    expect(id('NVIDIA RTX PRO 4000 Blackwell SFF Edition', 24467)).toBe(
      'rtx-pro-4000-blackwell-sff',
    );
    expect(id('NVIDIA RTX PRO 4000 Blackwell', 24467)).toBe('rtx-pro-4000-blackwell');
  });
  test('DGX Spark matches by name even when memory.total is [N/A]', () => {
    expect(id('NVIDIA GB10', Number('[N/A]'))).toBe('dgx-spark');
  });
  test('NaN VRAM never matches a VRAM-checked row', () => {
    expect(id('NVIDIA GeForce RTX 4090', NaN)).toBe('unknown');
  });
  test('cloud and older datacenter parts', () => {
    expect(id('Tesla T4', 15360)).toBe('t4');
    expect(id('Tesla V100-SXM2-16GB', 16160)).toBe('v100-16gb');
    expect(id('Tesla V100-SXM2-32GB', 32510)).toBe('v100-32gb');
    expect(id('Tesla P40', 24576)).toBe('tesla-p40');
    expect(id('NVIDIA A40', 46068)).toBe('a40');
    expect(id('NVIDIA L40', 46068)).toBe('l40');
    expect(id('NVIDIA L40S', 46068)).toBe('l40s');
    expect(id('NVIDIA H100 NVL', 95830)).toBe('h100-nvl');
  });
});
