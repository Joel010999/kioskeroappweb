import Image from "next/image";

export function BrandLogo({ sub = "Panel de operación" }: { sub?: string }) {
  return (
    <>
      <Image className="brand-logo" src="/logo.png" alt="La Casa del Kioskero" width={52} height={52} priority />
      <span className="brand-sub">{sub}</span>
    </>
  );
}
