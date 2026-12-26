// The clinic on top of a patient's own page, as its public site shows it: logo, name, branch.
export function ClinicLine({ name, branch, logo }: { name: string; branch: string; logo: string | null }) {
  return (
    <div className="mb-2 flex min-w-0 items-center gap-3">
      {logo && <img src={logo} alt="" className="h-10 w-auto max-w-[8rem] shrink-0 object-contain" />}
      <p className="m-0 grid min-w-0 text-[1.0625rem] font-semibold leading-tight [overflow-wrap:anywhere]">
        {name}
        <span className="text-[0.94rem] font-normal text-[var(--label-2)]">{branch}</span>
      </p>
    </div>
  );
}
