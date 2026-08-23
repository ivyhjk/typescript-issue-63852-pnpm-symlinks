// import FirstClass from './firstClass'; // --- IGNORE ---

class AnotherFirstClass {
  // import suggestions does not work
  protected firstClass = new FirstClass();
}

export default AnotherFirstClass;
