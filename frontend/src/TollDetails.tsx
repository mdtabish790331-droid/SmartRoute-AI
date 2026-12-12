type TollPlaza = {
  name: string;
  rate_inr: number | null;
};

type TollDetailsProps = {
  toll: boolean | null;
  tollPoints?: number | null;
  tollPlazas?: TollPlaza[];
  tollAmount?: number | null;
  tollAmountComplete?: boolean;
};

function rupees(amount: number) {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export default function TollDetails({
  toll,
  tollPoints,
  tollPlazas = [],
  tollAmount = null,
  tollAmountComplete = false,
}: TollDetailsProps) {
  if (toll === null) {
    return (
      <div className="toll-details">
        <p>🛣️ Toll: is route ka toll data available nahi hai (Unknown)</p>
      </div>
    );
  }

  if (toll === false) {
    return (
      <div className="toll-details">
        <p>🛣️ Toll: koi toll nahi mila</p>
      </div>
    );
  }

  return (
    <div className="toll-details">
      <p>
        🛣️ <strong>Toll: Yes</strong>
        {tollPlazas.length > 0 &&
          ` • ${tollPlazas.length} toll plaza${tollPlazas.length > 1 ? "s" : ""}`}
      </p>

      {tollPlazas.length > 0 ? (
        <ul>
          {tollPlazas.map((plaza) => (
            <li key={plaza.name}>
              {plaza.name} —{" "}
              {plaza.rate_inr !== null
                ? rupees(plaza.rate_inr)
                : "rate add nahi hai"}
            </li>
          ))}
        </ul>
      ) : (
        <p className="toll-note">
          {tollPoints ?? "Kuch"} toll point mile, par naam aur rate available
          nahi hai.
        </p>
      )}

      {tollPlazas.length > 0 && tollAmount !== null && (
        <p>
          {tollAmountComplete
            ? "Kul toll (car, ek taraf, approx): "
            : "Ab tak ka toll (adhura, kuch rate missing): "}
          <strong>{rupees(tollAmount)}</strong>
        </p>
      )}

      {tollPlazas.length > 0 && tollAmount === null && (
        <p>Toll ki raqam abhi pata nahi (rate add nahi kiye gaye).</p>
      )}

      {tollPlazas.length > 0 && !tollAmountComplete && (
        <p className="toll-note">
          Raqam dikhane ke liye <code>backend/data/toll_rates.json</code> mein
          har plaza ka current rate daalo.
        </p>
      )}

      <p className="toll-note">
        Plaza ki list 2020 ke NHAI data par based hai, isliye naye ya band hue
        plaza chhut ya galat ho sakte hain. Asli rate FASTag ya NHAI se confirm
        karo.
      </p>
    </div>
  );
}