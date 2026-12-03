import { Sequelize } from "sequelize";

const course = (sequelize) => {
  const course = sequelize.define("course", {
    id: {
      type: Sequelize.INTEGER,
      autoIncrement: true,
      primaryKey: true
    },
    title: Sequelize.STRING,
    needsRegistration: {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    isCircular: {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    description: Sequelize.STRING,
    startAt: { type: Sequelize.DataTypes.DATE, allowNull: true, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    endAt: { type: Sequelize.DataTypes.DATE, allowNull: true, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    // Archivado: el curso deja de aparecer en el listado de cursos, nada más. No afecta
    // balance, reportes, liquidaciones ni los selectores de curso (ver docs/feature-archivar-cursos.md).
    // El nulo hace de flag (null = activo) y además queda registrado cuándo se archivó.
    archivedAt: { type: Sequelize.DataTypes.DATE, allowNull: true, defaultValue: null },
  }, {});
  course.associate = function (models) {
    // associations can be defined here
  };
  return course;
};

export default course;