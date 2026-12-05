import { STATUS } from './util.js';

export default function ShipmentProgress({ status }) {
  const steps = ['pending', 'assigned', 'in_transit', 'delivered'];
  const next = { pending: 'Next: fleet operator assigns a driver.', assigned: 'Next: driver starts the trip.', in_transit: 'Next: track the journey and confirm delivery.', delivered: 'Delivery complete. Recipient details are saved.' };
  if (status === 'cancelled') return <div className="note">This shipment was cancelled.</div>;
  return <div className="shipment-progress"><ol aria-label="Shipment progress">{steps.map((step, i) => <li key={step} className={i <= steps.indexOf(status) ? 'complete' : ''} aria-current={step === status ? 'step' : undefined}><span>{i + 1}</span>{STATUS[step]}</li>)}</ol><small>{next[status]}</small></div>;
}
