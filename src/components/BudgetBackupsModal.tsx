import React from "react";
import Modal from "./Modal";
import BudgetBackupsPanel from "./BudgetBackupsPanel";

interface BudgetBackupsModalProps {
  open: boolean;
  onClose: () => void;
  onRestored?: () => void | Promise<void>;
}

const BudgetBackupsModal: React.FC<BudgetBackupsModalProps> = ({
  open,
  onClose,
  onRestored,
}) => {
  if (!open) return null;
  return (
    <Modal
      title="Sauvegardes du budget"
      subtitle="Enregistrez et restaurez l'état de votre budget (dépenses, revenus et stratégie d'épargne)."
      maxWidth="max-w-2xl"
      onClose={onClose}
    >
      <BudgetBackupsPanel onRestored={onRestored} />
    </Modal>
  );
};

export default BudgetBackupsModal;
