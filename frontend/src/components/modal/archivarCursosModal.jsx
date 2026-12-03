import React, { useState, useEffect, useContext, useMemo } from 'react';
import Modal from '../modal';
import ArchiveIcon from '@mui/icons-material/Archive';
import CustomCheckbox from '../checkbox/customCheckbox';
import coursesService from '../../services/coursesService';
import { Context } from '../../context/Context';

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const formatDate = (value) => {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/**
 * Etiqueta de camada derivada de la fecha de inicio ("Camada agosto 2024"). Los cursos se
 * crean por camada (año × cuatrimestre × modalidad), así que agrupar por camada es como la
 * usuaria los piensa — aunque el criterio para ser candidato sea la fecha de fin.
 */
const camadaLabel = (startAt) => {
  if (!startAt) return 'Sin fecha de inicio';
  const d = new Date(startAt);
  return `Camada ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
};

/**
 * Modal de archivado en lote. Trae los cursos ya finalizados y los muestra agrupados por
 * camada para que la usuaria confirme/destilde antes de archivar. El backend recibe la lista
 * explícita de ids confirmados, nunca un criterio.
 */
const ArchivarCursosModal = ({ isOpen, onClose, onSuccess }) => {
  const { changeAlertStatusAndMessage } = useContext(Context);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [selectedIds, setSelectedIds] = useState({});
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setIsLoadingList(true);
    coursesService.getArchivableCourses()
      .then((data) => {
        setCandidates(data);
        const initial = {};
        data.forEach((c) => { initial[c.id] = true; });
        setSelectedIds(initial);
      })
      .catch((e) => setError(e?.response?.data?.message || e?.message || 'Error al cargar los cursos finalizados.'))
      .finally(() => setIsLoadingList(false));
  }, [isOpen]);

  const groups = useMemo(() => {
    const byCamada = new Map();
    candidates.forEach((c) => {
      const key = camadaLabel(c.startAt);
      if (!byCamada.has(key)) byCamada.set(key, []);
      byCamada.get(key).push(c);
    });
    return [...byCamada.entries()];
  }, [candidates]);

  const checkedIds = candidates.filter((c) => selectedIds[c.id]).map((c) => c.id);

  const toggleCourse = (courseId) => {
    setSelectedIds((prev) => ({ ...prev, [courseId]: !prev[courseId] }));
  };

  const toggleGroup = (courses, value) => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      courses.forEach((c) => { next[c.id] = value; });
      return next;
    });
  };

  const handleSubmit = async () => {
    if (checkedIds.length === 0) {
      setError('Seleccioná al menos un curso para archivar.');
      return;
    }
    setError(null);
    setIsLoading(true);
    try {
      await coursesService.archiveCourses(checkedIds);
      changeAlertStatusAndMessage(true, 'success', `${checkedIds.length} curso(s) archivado(s) correctamente.`);
      if (typeof onSuccess === 'function') onSuccess();
      onClose();
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'No se pudieron archivar los cursos.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      size="small"
      onClose={onClose}
      icon={<ArchiveIcon />}
      open={isOpen}
      setDisplay={onClose}
      title="Archivar cursos finalizados"
      buttonText={isLoading ? (<><i className="fa fa-circle-o-notch fa-spin" /><span className="ml-2">Archivando...</span></>) : `Archivar ${checkedIds.length} curso(s)`}
      onClick={handleSubmit}
      buttonDisabled={isLoading || isLoadingList || checkedIds.length === 0}
    >
      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3 mb-3">{error}</p>
      )}

      {isLoadingList && <p className="text-sm text-gray-500">Buscando cursos finalizados...</p>}

      {!isLoadingList && candidates.length === 0 && !error && (
        <p className="text-sm text-gray-500">
          No hay cursos finalizados para archivar. Solo aparecen acá los cursos cuya fecha de
          fin ya pasó (los cursos circulares nunca se listan, porque no tienen fecha de fin).
        </p>
      )}

      {!isLoadingList && candidates.length > 0 && (
        <div className="flex flex-col gap-4">
          <p className="text-xs text-gray-500">
            Estos cursos ya terminaron. Los archivados dejan de aparecer en el listado de
            cursos, pero siguen contando normal en balance y reportes, y se pueden consultar
            desde la pestaña "Archivados".
          </p>

          {groups.map(([camada, courses]) => {
            const allChecked = courses.every((c) => selectedIds[c.id]);
            return (
              <div key={camada} className="flex flex-col gap-1 bg-gray-50 rounded-lg p-3">
                <div className="flex items-center justify-between border-b border-gray-200 pb-1 mb-1">
                  <span className="text-sm font-semibold text-gray-700">{camada}</span>
                  <button
                    type="button"
                    className="text-xs underline text-gray-500 hover:text-gray-700"
                    onClick={() => toggleGroup(courses, !allChecked)}
                  >
                    {allChecked ? 'Ninguno' : 'Todos'}
                  </button>
                </div>
                {courses.map((c) => (
                  <div key={c.id} className="flex items-center justify-between">
                    <CustomCheckbox
                      checked={!!selectedIds[c.id]}
                      label={c.title}
                      onChange={() => toggleCourse(c.id)}
                    />
                    <span className="text-xs text-gray-400 whitespace-nowrap ml-2">
                      finalizó {formatDate(c.endAt)}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
};

export default ArchivarCursosModal;
